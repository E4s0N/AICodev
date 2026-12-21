// oxlint-disable effecttsgo/node-builtin-import -- The test owns a temporary directory for the grant file.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { afterEach, describe, expect, it } from "vite-plus/test";

import {
  makeFileWindowPreviewGrantStore,
  makeMemoryWindowPreviewGrantStore,
  type WindowPreviewGrant,
} from "./WindowPreviewGrants.ts";

const grant = (
  sourceId: string,
  overrides: Partial<WindowPreviewGrant> = {},
): WindowPreviewGrant => ({
  version: 1,
  projectId: "project:1",
  sourceId,
  windowTitle: "Desktop Template",
  processPath: "D:\\Code\\demo\\bin\\app.exe",
  processStartTimeMs: 1_700_000_000_000,
  kind: "binary",
  approvedAt: "2026-12-18T12:00:00.000Z",
  ...overrides,
});

const tempDirectories: Array<string> = [];

afterEach(async () => {
  for (const directory of tempDirectories.splice(0)) {
    await NodeFSP.rm(directory, { recursive: true, force: true });
  }
});

describe("window preview grants", () => {
  it("remembers, lists, replaces, and forgets grants", async () => {
    const store = makeMemoryWindowPreviewGrantStore();
    await store.remember(grant("window:1"));
    await store.remember(grant("window:2", { kind: "web", previewUrl: "http://127.0.0.1:5173/" }));
    await store.remember(grant("window:1", { windowTitle: "Desktop Template v2" }));
    expect((await store.list()).map((entry) => entry.sourceId)).toEqual(["window:2", "window:1"]);
    expect((await store.list())[1]?.windowTitle).toBe("Desktop Template v2");
    await store.forget({ projectId: "project:1", sourceId: "window:2" });
    expect((await store.list()).map((entry) => entry.sourceId)).toEqual(["window:1"]);
    await store.forget({ projectId: "other", sourceId: "window:1" });
    expect(await store.list()).toHaveLength(1);
  });

  it("persists grants across store instances and tolerates a corrupt file", async () => {
    const directory = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "aicodev-grants-test-"));
    tempDirectories.push(directory);
    const filePath = NodePath.join(directory, "nested", "window-preview-grants.json");
    const first = makeFileWindowPreviewGrantStore(filePath);
    await first.remember(grant("window:1"));
    await first.remember(grant("window:2"));

    const second = makeFileWindowPreviewGrantStore(filePath);
    expect((await second.list()).map((entry) => entry.sourceId)).toEqual(["window:1", "window:2"]);
    await second.forget({ projectId: "project:1", sourceId: "window:1" });

    const third = makeFileWindowPreviewGrantStore(filePath);
    expect((await third.list()).map((entry) => entry.sourceId)).toEqual(["window:2"]);

    await NodeFSP.writeFile(filePath, "{not json", "utf8");
    expect(await third.list()).toEqual([]);
  });

  it("caps retained grants and ignores malformed rows", async () => {
    const store = makeMemoryWindowPreviewGrantStore();
    for (let index = 0; index < 70; index += 1) {
      await store.remember(grant(`window:${index}`));
    }
    const rows = await store.list();
    expect(rows).toHaveLength(64);
    expect(rows[0]?.sourceId).toBe("window:6");
    expect(rows.at(-1)?.sourceId).toBe("window:69");

    const directory = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "aicodev-grants-test-"));
    tempDirectories.push(directory);
    const filePath = NodePath.join(directory, "window-preview-grants.json");
    await NodeFSP.writeFile(
      filePath,
      JSON.stringify({
        version: 1,
        grants: [
          grant("window:1"),
          { version: 1 },
          null,
          grant("window:2", { processStartTimeMs: -1 }),
          grant("window:3", { processStartTimeMs: Number.NaN }),
        ],
      }),
      "utf8",
    );
    expect(await makeFileWindowPreviewGrantStore(filePath).list()).toEqual([grant("window:1")]);
  });
});
