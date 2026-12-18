import { describe, expect, it } from "vite-plus/test";

import {
  classifyWindowPreviewReplacements,
  collectWindowsProcessAncestorIds,
  isWindowPreviewReplacement,
  normalizeWindowPreviewProcessPath,
  parseWindowsProcessParentTable,
  type WindowPreviewProcessIdentity,
  type WindowPreviewProcessLineage,
  type WindowPreviewReplacementCandidate,
} from "./WindowPreviewReplacement.ts";

const identity = (
  processId: number,
  processStartTimeMs: number | undefined,
  processPath?: string,
): WindowPreviewProcessIdentity => ({
  processId,
  ...(processStartTimeMs === undefined ? {} : { processStartTimeMs }),
  ...(processPath === undefined ? {} : { processPath }),
});

const lineage = (
  processPath: string,
  ancestors: ReadonlyArray<WindowPreviewProcessIdentity>,
  processStartTimeMs?: number,
): WindowPreviewProcessLineage => ({
  processPath,
  ...(processStartTimeMs === undefined ? {} : { processStartTimeMs }),
  ancestors,
});

const candidate = (
  key: string,
  processPath: string,
  ancestors: ReadonlyArray<WindowPreviewProcessIdentity>,
  processStartTimeMs?: number,
): WindowPreviewReplacementCandidate => ({
  key,
  processPath,
  ...(processStartTimeMs === undefined ? {} : { processStartTimeMs }),
  ancestors,
});

describe("window preview process path normalization", () => {
  it("treats equivalent Windows artifact paths as the same path", () => {
    expect(normalizeWindowPreviewProcessPath("\\\\?\\C:\\Code\\Demo\\\\App.EXE")).toBe(
      "c:\\code\\demo\\app.exe",
    );
    expect(normalizeWindowPreviewProcessPath("c:/code/demo/app.exe/")).toBe(
      "c:\\code\\demo\\app.exe",
    );
    expect(normalizeWindowPreviewProcessPath("  ")).toBe("");
  });
});

describe("window preview replacement identity", () => {
  const oldLineage = lineage(
    "D:\\Code\\demo\\hello-world-go\\bin\\app.exe",
    [identity(30316, 500, "C:\\Tools\\wails3.exe"), identity(8992, 400, "C:\\Windows\\cmd.exe")],
    1000,
  );

  it("matches the same normalized artifact path when a nearby ancestor survives", () => {
    expect(
      isWindowPreviewReplacement(
        oldLineage,
        candidate(
          "new",
          "d:/code/DEMO/hello-world-go/bin/APP.EXE",
          [
            identity(30316, 500, "C:\\Tools\\wails3.exe"),
            identity(8992, 400, "C:\\Windows\\cmd.exe"),
          ],
          2000,
        ),
      ),
    ).toBe(true);
  });

  it("rejects a different executable path even when the launcher is shared", () => {
    expect(
      isWindowPreviewReplacement(
        oldLineage,
        candidate(
          "other-project",
          "D:\\Code\\demo\\other\\bin\\app.exe",
          [identity(30316, 500, "C:\\Tools\\wails3.exe")],
          2000,
        ),
      ),
    ).toBe(false);
  });

  it("rejects the same process instance and PID-reused ancestors", () => {
    expect(
      isWindowPreviewReplacement(
        oldLineage,
        candidate("same-start", oldLineage.processPath, [identity(30316, 500)], 1000),
      ),
    ).toBe(false);
    expect(
      isWindowPreviewReplacement(
        oldLineage,
        candidate("different-start", oldLineage.processPath, [identity(30316, 900)], 2000),
      ),
    ).toBe(false);
    expect(
      isWindowPreviewReplacement(
        oldLineage,
        candidate("no-start", oldLineage.processPath, [identity(30316, undefined)], 2000),
      ),
    ).toBe(false);
  });

  it("requires a nearby shared ancestor, not only the shared login or agent root", () => {
    const deepOld = lineage(oldLineage.processPath, [
      identity(1, 10),
      identity(2, 10),
      identity(3, 10),
      identity(4, 10),
      identity(5, 10),
    ]);
    const sharedAtDepthFour = [
      identity(11, 10),
      identity(12, 10),
      identity(13, 10),
      identity(14, 10),
      identity(5, 10),
    ];
    expect(
      isWindowPreviewReplacement(
        deepOld,
        candidate("new", oldLineage.processPath, sharedAtDepthFour),
      ),
    ).toBe(false);
    expect(
      isWindowPreviewReplacement(
        lineage(oldLineage.processPath, [identity(5, 10), identity(3, 10), identity(2, 10)]),
        candidate("new", oldLineage.processPath, [identity(8, 10), identity(3, 10)]),
      ),
    ).toBe(true);
  });

  it("classifies zero, one, and multiple verified replacements without guessing", () => {
    const next = (key: string, parentStart: number, path = oldLineage.processPath) =>
      candidate(key, path, [identity(30316, parentStart)]);
    expect(classifyWindowPreviewReplacements(oldLineage, [])._tag).toBe("none");
    expect(classifyWindowPreviewReplacements(oldLineage, [next("unrelated", 900)])).toEqual({
      _tag: "none",
    });
    expect(
      classifyWindowPreviewReplacements(oldLineage, [
        next("first", 500),
        next("unrelated", 900),
        next("wrong-path", 500, "D:\\Code\\demo\\other\\app.exe"),
      ]),
    ).toEqual({ _tag: "match", key: "first" });
    expect(
      classifyWindowPreviewReplacements(oldLineage, [
        next("first", 500),
        next("second", 500),
        next("unrelated", 900),
      ]),
    ).toEqual({ _tag: "ambiguous", keys: ["first", "second"] });
  });
});

describe("Windows process parent table helpers", () => {
  it("parses tolerant pid pairs and ignores malformed rows", () => {
    const parents = parseWindowsProcessParentTable(
      " 30784 30316\r\n30316,8992\nbad row\n0 10\n12 0\n13 14\n",
    );
    expect([...parents]).toEqual([
      [30784, 30316],
      [30316, 8992],
      [12, 0],
      [13, 14],
    ]);
    expect(collectWindowsProcessAncestorIds(parents, 30784, 8)).toEqual([30316, 8992]);
    expect(collectWindowsProcessAncestorIds(parents, 12, 8)).toEqual([]);
    expect(collectWindowsProcessAncestorIds(parents, 999, 8)).toEqual([]);
  });

  it("stops on cycles and respects the ancestor limit", () => {
    const parents = parseWindowsProcessParentTable("1 2\n2 3\n3 1\n4 1\n");
    expect(collectWindowsProcessAncestorIds(parents, 1, 8)).toEqual([2, 3]);
    expect(collectWindowsProcessAncestorIds(parents, 4, 1)).toEqual([1]);
    expect(collectWindowsProcessAncestorIds(parents, 4, 0)).toEqual([]);
  });
});
