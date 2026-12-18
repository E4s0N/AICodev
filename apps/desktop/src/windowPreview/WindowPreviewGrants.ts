// oxlint-disable effecttsgo/node-builtin-import -- This desktop-main preference file is read and written directly outside an Effect service.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

export type WindowPreviewGrantKind = "binary" | "web" | "manual";

/** A window approved once on this desktop; later preview requests for the same window skip the picker. */
export interface WindowPreviewGrant {
  readonly version: 1;
  readonly projectId: string;
  readonly sourceId: string;
  readonly windowTitle: string;
  readonly processPath?: string;
  readonly processStartTimeMs?: number;
  readonly kind: WindowPreviewGrantKind;
  readonly previewUrl?: string;
  readonly approvedAt: string;
}

export interface WindowPreviewGrantStore {
  readonly list: () => Promise<ReadonlyArray<WindowPreviewGrant>>;
  readonly remember: (grant: WindowPreviewGrant) => Promise<void>;
  readonly forget: (input: {
    readonly projectId: string;
    readonly sourceId: string;
  }) => Promise<void>;
}

export const WINDOW_PREVIEW_GRANTS_MAX = 64;

const grantKey = (input: { readonly projectId: string; readonly sourceId: string }): string =>
  `${input.projectId}\u0000${input.sourceId}`;

const isGrant = (value: unknown): value is WindowPreviewGrant => {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    record["version"] === 1 &&
    typeof record["projectId"] === "string" &&
    record["projectId"].length > 0 &&
    typeof record["sourceId"] === "string" &&
    record["sourceId"].length > 0 &&
    typeof record["windowTitle"] === "string" &&
    (record["processPath"] === undefined || typeof record["processPath"] === "string") &&
    (record["processStartTimeMs"] === undefined ||
      (typeof record["processStartTimeMs"] === "number" &&
        Number.isSafeInteger(record["processStartTimeMs"]) &&
        record["processStartTimeMs"] > 0)) &&
    (record["kind"] === "binary" || record["kind"] === "web" || record["kind"] === "manual") &&
    (record["previewUrl"] === undefined || typeof record["previewUrl"] === "string") &&
    typeof record["approvedAt"] === "string"
  );
};

export const makeMemoryWindowPreviewGrantStore = (
  initial: ReadonlyArray<WindowPreviewGrant> = [],
): WindowPreviewGrantStore => {
  const grants = new Map(initial.map((grant) => [grantKey(grant), grant]));
  return {
    list: async () => [...grants.values()],
    remember: async (grant) => {
      grants.delete(grantKey(grant));
      grants.set(grantKey(grant), grant);
      while (grants.size > WINDOW_PREVIEW_GRANTS_MAX) {
        const oldest = grants.keys().next().value;
        if (oldest === undefined) break;
        grants.delete(oldest);
      }
    },
    forget: async (input) => {
      grants.delete(grantKey(input));
    },
  };
};

/**
 * State-dir backed store for remembered window approvals. Writes are serialized so concurrent
 * requests cannot lose each other's grants; a malformed file reads as empty rather than blocking
 * the preview flow.
 */
export const makeFileWindowPreviewGrantStore = (filePath: string): WindowPreviewGrantStore => {
  let queue: Promise<void> = Promise.resolve();
  const serialized = <T>(operation: () => Promise<T>): Promise<T> => {
    const next = queue.then(operation, operation);
    queue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  };
  const read = async (): Promise<Array<WindowPreviewGrant>> => {
    try {
      const raw = await NodeFSP.readFile(filePath, "utf8");
      const parsed: unknown = JSON.parse(raw);
      const rows = Array.isArray(parsed)
        ? parsed
        : typeof parsed === "object" &&
            parsed !== null &&
            Array.isArray((parsed as Record<string, unknown>)["grants"])
          ? ((parsed as Record<string, unknown>)["grants"] as Array<unknown>)
          : [];
      return rows.filter(isGrant).slice(-WINDOW_PREVIEW_GRANTS_MAX);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        // A corrupt or unreadable file must not grant anything or stop the preview flow.
      }
      return [];
    }
  };
  const write = async (grants: ReadonlyArray<WindowPreviewGrant>): Promise<void> => {
    await NodeFSP.mkdir(NodePath.dirname(filePath), { recursive: true });
    await NodeFSP.writeFile(
      filePath,
      `${JSON.stringify({ version: 1, grants }, null, 2)}\n`,
      "utf8",
    );
  };
  return {
    list: () => serialized(read),
    remember: (grant) =>
      serialized(async () => {
        const grants = await read();
        const next = grants.filter((entry) => grantKey(entry) !== grantKey(grant));
        next.push(grant);
        await write(next.slice(-WINDOW_PREVIEW_GRANTS_MAX));
      }),
    forget: (input) =>
      serialized(async () => {
        const grants = await read();
        const next = grants.filter((entry) => grantKey(entry) !== grantKey(input));
        await write(next);
      }),
  };
};
