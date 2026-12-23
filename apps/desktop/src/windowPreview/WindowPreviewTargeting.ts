import type {
  WindowPreviewSource,
  WindowPreviewWindowVisibility,
} from "./WindowPreviewHostPort.ts";

/**
 * Pure helpers for choosing the default window to preview. Process paths come from the desktop
 * adapter; everything here stays testable without Electron or the OS.
 */

const EXCLUDED_PROJECT_SEGMENTS = new Set([
  ".cache",
  ".git",
  ".next",
  ".nuxt",
  ".pnpm",
  ".svelte-kit",
  ".task",
  ".turbo",
  ".venv",
  ".vscode",
  ".yarn",
  "__pycache__",
  "node_modules",
  "site-packages",
  "venv",
]);
// A project's virtualenv interpreter is its own window process even though .venv is excluded
// from general artifact discovery (Electron and other libraries under it are not app binaries).
const PROJECT_PYTHON_INTERPRETER_PATH =
  /^(?:\.venv|venv)\/(?:scripts|bin)\/pythonw?(?:\d+(?:\.\d+)*)?(?:\.exe)?$/;

const BROWSER_PROCESS_NAMES = new Set([
  "arc",
  "brave",
  "brave browser",
  "chrome",
  "chromium",
  "epiphany",
  "falkon",
  "firefox",
  "floorp",
  "google chrome",
  "google chrome canary",
  "iexplore",
  "librewolf",
  "microsoft edge",
  "msedge",
  "opera",
  "orion",
  "qutebrowser",
  "safari",
  "thorium",
  "vivaldi",
  "waterfox",
  "yandex",
  "zen",
]);

function normalizePathForComparison(value: string): string {
  const parts = value
    .replace(/\\/g, "/")
    .replace(/\/+/g, "/")
    .replace(/\/+$/, "")
    .toLowerCase()
    .split("/");
  const normalized: Array<string> = [];
  for (const part of parts) {
    if (part === "" || part === ".") continue;
    if (part === "..") {
      const previous = normalized.at(-1);
      if (previous !== undefined && previous !== ".." && !/^[a-z]:$/.test(previous)) {
        normalized.pop();
      } else if (previous === undefined) {
        normalized.push("..");
      }
      continue;
    }
    normalized.push(part);
  }
  return normalized.join("/");
}

const isInsideRoot = (filePath: string, root: string): boolean =>
  filePath.length > root.length && filePath.startsWith(`${root}/`);

/** A running project-local executable is treated as the project's binary artifact window. */
export function isProjectArtifactProcessPath(
  processPath: string | undefined,
  workspaceRoots: ReadonlyArray<string>,
): boolean {
  if (processPath === undefined || processPath.trim().length === 0 || workspaceRoots.length === 0) {
    return false;
  }
  const normalized = normalizePathForComparison(processPath);
  for (const rawRoot of workspaceRoots) {
    const root = normalizePathForComparison(rawRoot);
    if (root.length === 0 || !isInsideRoot(normalized, root)) continue;
    const relative = normalized.slice(root.length + 1);
    if (PROJECT_PYTHON_INTERPRETER_PATH.test(relative)) return true;
    const segments = relative.split("/");
    if (segments.some((segment) => EXCLUDED_PROJECT_SEGMENTS.has(segment))) continue;
    return true;
  }
  return false;
}

// A shared Electron runtime can suggest a local picker choice, never an auto-approved artifact.
export function isProjectElectronWindow(source: WindowPreviewSource, roots: ReadonlyArray<string>) {
  const path = normalizePathForComparison(source.processPath ?? "");
  return (
    /\/node_modules\/electron\/dist\/electron(?:\.exe|\.app\/contents\/macos\/electron)?$/.test(
      path,
    ) && roots.some((root) => isInsideRoot(path, normalizePathForComparison(root)))
  );
}

export function findBinaryArtifactWindows(
  sources: ReadonlyArray<WindowPreviewSource>,
  workspaceRoots: ReadonlyArray<string>,
): ReadonlyArray<WindowPreviewSource> {
  return sources.filter((source) =>
    isProjectArtifactProcessPath(source.processPath, workspaceRoots),
  );
}

const GENERIC_PROJECT_NAME_TOKENS = new Set([
  "app",
  "apps",
  "application",
  "client",
  "code",
  "data",
  "demo",
  "desktop",
  "file",
  "files",
  "info",
  "local",
  "main",
  "project",
  "python",
  "repo",
  "server",
  "source",
  "test",
  "tests",
  "tool",
  "tools",
  "window",
  "windows",
]);

const tokenize = (value: string): ReadonlyArray<string> =>
  value
    .normalize("NFKC")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((token) => token.length > 0);

/**
 * A Python interpreter can live outside the project or in its shared venv, so process path alone
 * cannot name the project. Pair the Python runtime with a distinctive project name token in the
 * window title as a picker suggestion; approval still stays local.
 */
export function isProjectPythonWindow(
  source: WindowPreviewSource,
  workspaceRoots: ReadonlyArray<string>,
  projectTitle: string | undefined,
): boolean {
  if (
    source.processPath === undefined ||
    workspaceRoots.length === 0 ||
    projectTitle === undefined
  ) {
    return false;
  }
  if (!/^(?:pythonw?|pyw?)(?:\d+(?:\.\d+)*)?$/.test(processImageName(source.processPath))) {
    return false;
  }
  const titleTokens = new Set(tokenize(source.name));
  const projectNames = [
    projectTitle,
    ...workspaceRoots.map(
      (root) =>
        root
          .replace(/[\\/]+$/u, "")
          .split(/[\\/]/u)
          .at(-1) ?? "",
    ),
  ];
  const distinctive = new Set(
    projectNames
      .flatMap(tokenize)
      .filter((token) => token.length >= 4 && !GENERIC_PROJECT_NAME_TOKENS.has(token)),
  );
  return [...distinctive].some((token) => titleTokens.has(token));
}

export function findProjectWindows(
  sources: ReadonlyArray<WindowPreviewSource>,
  workspaceRoots: ReadonlyArray<string>,
  projectTitle?: string,
): ReadonlyArray<WindowPreviewSource> {
  return sources.filter(
    (source) =>
      isProjectArtifactProcessPath(source.processPath, workspaceRoots) ||
      isProjectPythonWindow(source, workspaceRoots, projectTitle),
  );
}

/**
 * Combines capture enumeration with native window visibility. A window that is minimized or
 * hidden can disappear from the enumerator while it still exists; that is a temporary pause, not
 * a close. Native visibility is unavailable on other adapters, which keeps the old close behavior.
 */
export function resolveCaptureVisibility(
  sourcePresent: boolean,
  windowVisibility: WindowPreviewWindowVisibility | undefined,
): "visible" | "hidden" | "gone" {
  if (windowVisibility === "gone") return "gone";
  if (windowVisibility === "hidden") return "hidden";
  if (windowVisibility === "visible") return sourcePresent ? "visible" : "hidden";
  return sourcePresent ? "visible" : "gone";
}

const processImageName = (processPath: string): string => {
  const base = processPath.replace(/\\/g, "/").split("/").pop() ?? "";
  return base.toLowerCase().replace(/\.exe$/, "");
};

export function isBrowserWindowSource(source: WindowPreviewSource): boolean {
  if (source.processPath === undefined) return false;
  return BROWSER_PROCESS_NAMES.has(processImageName(source.processPath));
}

export interface ChooseBrowserWindowInput {
  readonly before: ReadonlyArray<WindowPreviewSource>;
  readonly after: ReadonlyArray<WindowPreviewSource>;
  readonly foregroundSourceId: string | null;
  readonly previousForegroundSourceId: string | null;
  readonly ownSourceIds: ReadonlySet<string>;
}

/** Pick the window the default browser opened (or reused) for a web preview URL. */
export function chooseBrowserWindowSource(
  input: ChooseBrowserWindowInput,
): WindowPreviewSource | undefined {
  const allowed = input.after.filter(
    (source) =>
      source.id.startsWith("window:") &&
      source.name.trim().length > 0 &&
      !input.ownSourceIds.has(source.id),
  );
  const afterById = new Map(allowed.map((source) => [source.id, source]));
  const beforeById = new Map(input.before.map((source) => [source.id, source]));

  const foreground =
    input.foregroundSourceId === null ? undefined : afterById.get(input.foregroundSourceId);
  if (foreground !== undefined) {
    const foregroundChanged = foreground.id !== input.previousForegroundSourceId;
    const foregroundBefore = beforeById.get(foreground.id);
    if (
      foregroundChanged ||
      isBrowserWindowSource(foreground) ||
      foregroundBefore === undefined ||
      foregroundBefore.name !== foreground.name
    ) {
      return foreground;
    }
  }

  const browserCandidates = allowed.filter(isBrowserWindowSource);
  const changedBrowser = browserCandidates.find((source) => {
    const before = beforeById.get(source.id);
    return before === undefined || before.name !== source.name;
  });
  if (changedBrowser !== undefined) return changedBrowser;

  const newWindow = allowed.find((source) => !beforeById.has(source.id));
  if (newWindow !== undefined) return newWindow;

  if (browserCandidates.length === 1) return browserCandidates[0];
  return undefined;
}

export function matchesRememberedGrant(
  grant: {
    readonly projectId: string;
    readonly sourceId: string;
    readonly processPath?: string;
    readonly processStartTimeMs?: number;
    readonly windowTitle?: string;
  },
  projectId: string,
  source: WindowPreviewSource,
): boolean {
  if (grant.projectId !== projectId || grant.sourceId !== source.id) return false;
  // A window handle can be reused after a process restart, and a title can change at any time.
  // Only the same project handle + executable + process creation time is safe to auto-approve;
  // legacy grants or adapters without native process identity fall back to manual confirmation.
  if (grant.processPath === undefined || source.processPath === undefined) return false;
  if (grant.processStartTimeMs === undefined || source.processStartTimeMs === undefined) {
    return false;
  }
  return (
    normalizePathForComparison(grant.processPath) ===
      normalizePathForComparison(source.processPath) &&
    grant.processStartTimeMs === source.processStartTimeMs
  );
}

export function findRememberedSource(
  sources: ReadonlyArray<WindowPreviewSource>,
  grants: ReadonlyArray<{
    readonly projectId: string;
    readonly sourceId: string;
    readonly processPath?: string;
    readonly processStartTimeMs?: number;
    readonly windowTitle?: string;
  }>,
  projectId: string,
): WindowPreviewSource | undefined {
  return sources.find((source) =>
    grants.some((grant) => matchesRememberedGrant(grant, projectId, source)),
  );
}
