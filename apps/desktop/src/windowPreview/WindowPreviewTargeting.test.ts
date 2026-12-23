import { describe, expect, it } from "vite-plus/test";

import {
  chooseBrowserWindowSource,
  findBinaryArtifactWindows,
  findProjectWindows,
  findRememberedSource,
  isProjectArtifactProcessPath,
  isProjectPythonWindow,
  matchesRememberedGrant,
  resolveCaptureVisibility,
} from "./WindowPreviewTargeting.ts";
import type { WindowPreviewSource } from "./WindowPreviewHostPort.ts";

const ROOT = "D:\\Code\\demo\\hello-world-go";

const source = (
  id: string,
  name: string,
  processPath?: string,
  processStartTimeMs?: number,
): WindowPreviewSource => ({
  id,
  name,
  ...(processPath === undefined ? {} : { processPath }),
  ...(processStartTimeMs === undefined ? {} : { processStartTimeMs }),
});

describe("window preview auto targeting", () => {
  it("treats a running project-local executable as the project's binary artifact window", () => {
    expect(
      isProjectArtifactProcessPath(`${ROOT}\\bin\\go-wails3-shadcn-template-dev.exe`, [ROOT]),
    ).toBe(true);
    expect(
      isProjectArtifactProcessPath(
        "d:/code/DEMO/hello-world-go/bin/go-wails3-shadcn-template.exe",
        [ROOT + "\\"],
      ),
    ).toBe(true);
    expect(
      isProjectArtifactProcessPath(`${ROOT}\\node_modules\\electron\\dist\\electron.exe`, [ROOT]),
    ).toBe(false);
    expect(isProjectArtifactProcessPath(`${ROOT}\\..\\other\\app.exe`, [ROOT])).toBe(false);
    expect(isProjectArtifactProcessPath("C:\\Windows\\System32\\notepad.exe", [ROOT])).toBe(false);
    expect(isProjectArtifactProcessPath(undefined, [ROOT])).toBe(false);
  });

  it("returns project artifact windows for auto-selection and ambiguity handling, including worktrees", () => {
    const sources = [
      source("window:1", "Notepad", "C:\\Windows\\System32\\notepad.exe"),
      source("window:2", "Desktop Template", `${ROOT}\\bin\\go-wails3-shadcn-template-dev.exe`),
      source("window:3", "Quarterly report - Notepad", "C:\\Windows\\System32\\notepad.exe"),
    ];
    expect(findBinaryArtifactWindows(sources, [ROOT]).map((entry) => entry.id)).toEqual([
      "window:2",
    ]);
    expect(
      findBinaryArtifactWindows(
        [
          source(
            "window:4",
            "Worktree app",
            "D:\\Code\\demo\\hello-world-go-worktree\\bin\\go-wails3-shadcn-template-dev.exe",
          ),
        ],
        [ROOT, "D:\\Code\\demo\\hello-world-go-worktree"],
      ).map((entry) => entry.id),
    ).toEqual(["window:4"]);
    expect(findBinaryArtifactWindows(sources, [])).toEqual([]);
    expect(
      findBinaryArtifactWindows(
        [
          ...sources,
          source("window:5", "Desktop Template", `${ROOT}\\bin\\go-wails3-shadcn-template-dev.exe`),
        ],
        [ROOT],
      ).map((entry) => entry.id),
    ).toEqual(["window:2", "window:5"]);
  });

  it("recognizes a Python desktop app's project virtualenv and titled runtime window", () => {
    const pythonRoot = "D:\\Code\\Python\\medassist-info-sender-py";
    expect(
      isProjectArtifactProcessPath(`${pythonRoot}\\.venv\\Scripts\\python.exe`, [pythonRoot]),
    ).toBe(true);
    expect(
      isProjectArtifactProcessPath(`${pythonRoot}\\.venv\\Scripts\\pythonw.exe`, [pythonRoot]),
    ).toBe(true);
    expect(isProjectArtifactProcessPath("C:\\Python311\\python.exe", [pythonRoot])).toBe(false);
    const titled = source(
      "window:medassist",
      "MedAssist   ·   患者数据工作站",
      "C:\\Python311\\python.exe",
    );
    expect(isProjectPythonWindow(titled, [pythonRoot], "medassist-info-sender-py")).toBe(true);
    const unrelated = source("window:other", "Other Python window", "C:\\Python311\\python.exe");
    expect(
      findProjectWindows(
        [titled, unrelated, source("window:note", "Notepad", "C:\\Windows\\notepad.exe")],
        [pythonRoot],
        "medassist-info-sender-py",
      ).map((entry) => entry.id),
    ).toEqual(["window:medassist"]);
    expect(findProjectWindows([unrelated], [pythonRoot], "medassist-info-sender-py")).toEqual([]);
  });

  it("reuses the approved window and ignores title changes once a grant matches", () => {
    const grant = {
      projectId: "project:1",
      sourceId: "window:2",
      processPath: `${ROOT}\\bin\\go-wails3-shadcn-template-dev.exe`,
      processStartTimeMs: 1_700_000_000_000,
      windowTitle: "Desktop Template",
    };
    expect(
      matchesRememberedGrant(
        grant,
        "project:1",
        source(
          "window:2",
          "Desktop Template - v2",
          `${ROOT.toUpperCase()}\\bin\\go-wails3-shadcn-template-dev.exe`,
          1_700_000_000_000,
        ),
      ),
    ).toBe(true);
    expect(
      matchesRememberedGrant(
        grant,
        "project:2",
        source("window:2", "Desktop Template", grant.processPath, grant.processStartTimeMs),
      ),
    ).toBe(false);
    expect(
      findRememberedSource(
        [source("window:9", "Another window", "C:\\app.exe", 1_700_000_000_000)],
        [grant],
        "project:1",
      ),
    ).toBeUndefined();
  });

  it("requires the same process start time and never falls back to the window title", () => {
    const grant = {
      projectId: "project:1",
      sourceId: "window:2",
      processPath: "C:\\app.exe",
      processStartTimeMs: 100,
      windowTitle: "Desktop Template",
    };
    expect(
      matchesRememberedGrant(
        grant,
        "project:1",
        source("window:2", "Desktop Template", "C:\\app.exe", 101),
      ),
    ).toBe(false);
    expect(
      matchesRememberedGrant(
        { projectId: "project:1", sourceId: "window:2", processPath: "C:\\app.exe" },
        "project:1",
        source("window:2", "Desktop Template", "C:\\app.exe", 100),
      ),
    ).toBe(false);
    expect(
      matchesRememberedGrant(
        grant,
        "project:1",
        source("window:2", "Desktop Template", "C:\\app.exe"),
      ),
    ).toBe(false);
    expect(
      matchesRememberedGrant(
        { projectId: "project:1", sourceId: "window:2", windowTitle: "Desktop Template" },
        "project:1",
        source("window:2", "Desktop Template"),
      ),
    ).toBe(false);
  });

  it("selects the browser window that came to the foreground after opening a preview URL", () => {
    const before = [
      source("window:aicodev", "aicodev (Dev)", "D:\\AICodev\\electron.exe"),
      source("window:edge", "New tab - Microsoft Edge", "C:\\Program Files\\Edge\\msedge.exe"),
    ];
    const after = [
      source("window:aicodev", "aicodev (Dev)", "D:\\AICodev\\electron.exe"),
      source("window:edge", "Vite + React - Microsoft Edge", "C:\\Program Files\\Edge\\msedge.exe"),
    ];
    expect(
      chooseBrowserWindowSource({
        before,
        after,
        foregroundSourceId: "window:edge",
        previousForegroundSourceId: "window:aicodev",
        ownSourceIds: new Set(["window:aicodev"]),
      })?.id,
    ).toBe("window:edge");
  });

  it("finds a new browser window when the foreground does not change", () => {
    const before = [source("window:old", "Editor", "C:\\Program Files\\Code\\Code.exe")];
    const after = [
      ...before,
      source("window:new", "Preview page - Google Chrome", "C:\\Chrome\\chrome.exe"),
    ];
    expect(
      chooseBrowserWindowSource({
        before,
        after,
        foregroundSourceId: "window:old",
        previousForegroundSourceId: "window:old",
        ownSourceIds: new Set(),
      })?.id,
    ).toBe("window:new");
  });

  it("prefers a new or changed browser window over other unrelated new windows", () => {
    const before = [source("window:chrome", "Start - Google Chrome", "C:\\Chrome\\chrome.exe")];
    const after = [
      source("window:chrome", "Project preview - Google Chrome", "C:\\Chrome\\chrome.exe"),
      source("window:other", "Update notice", "C:\\Updater\\updater.exe"),
    ];
    expect(
      chooseBrowserWindowSource({
        before,
        after,
        foregroundSourceId: null,
        previousForegroundSourceId: null,
        ownSourceIds: new Set(),
      })?.id,
    ).toBe("window:chrome");
  });

  it("never selects AICodev's own windows", () => {
    const own = new Set(["window:aicodev"]);
    expect(
      chooseBrowserWindowSource({
        before: [],
        after: [source("window:aicodev", "aicodev (Dev)", "D:\\AICodev\\electron.exe")],
        foregroundSourceId: "window:aicodev",
        previousForegroundSourceId: null,
        ownSourceIds: own,
      }),
    ).toBeUndefined();
  });

  it("treats a minimized or hidden window as paused and a destroyed one as gone", () => {
    expect(resolveCaptureVisibility(true, "visible")).toBe("visible");
    expect(resolveCaptureVisibility(false, "hidden")).toBe("hidden");
    expect(resolveCaptureVisibility(true, "hidden")).toBe("hidden");
    expect(resolveCaptureVisibility(false, "gone")).toBe("gone");
    expect(resolveCaptureVisibility(true, "gone")).toBe("gone");
    // A visible window that temporarily drops out of the capture enumerator is not closed.
    expect(resolveCaptureVisibility(false, "visible")).toBe("hidden");
    // Adapters without native visibility keep the old close-on-disappear behavior.
    expect(resolveCaptureVisibility(false, undefined)).toBe("gone");
    expect(resolveCaptureVisibility(true, "unknown")).toBe("visible");
  });
});
