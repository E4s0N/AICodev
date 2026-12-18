/** Pure process-relationship checks for C3 window replacement after a managed app rebuild. */

export interface WindowPreviewProcessIdentity {
  readonly processId: number;
  readonly processStartTimeMs?: number;
  readonly processPath?: string;
}

export interface WindowPreviewProcessLineage {
  readonly processPath: string;
  readonly processStartTimeMs?: number;
  /** Nearest ancestor first, excluding the window process itself. */
  readonly ancestors: ReadonlyArray<WindowPreviewProcessIdentity>;
}

export interface WindowPreviewReplacementCandidate {
  readonly key: string;
  readonly processPath: string;
  readonly processStartTimeMs?: number;
  readonly ancestors: ReadonlyArray<WindowPreviewProcessIdentity>;
}

export type WindowPreviewReplacementMatch =
  | { readonly _tag: "none" }
  | { readonly _tag: "match"; readonly key: string }
  | { readonly _tag: "ambiguous"; readonly keys: ReadonlyArray<string> };

/**
 * The nearest shared ancestor must be within this many levels of both the old and new window
 * processes. A deeper common ancestor (agent host, terminal emulator, explorer) only proves the
 * same login session, not the same task launching the replacement.
 */
export const WINDOW_PREVIEW_REPLACEMENT_ANCESTOR_DEPTH = 4;

export const normalizeWindowPreviewProcessPath = (value: string): string => {
  let trimmed = value.trim();
  if (trimmed.startsWith("\\\\?\\")) trimmed = trimmed.slice(4);
  return trimmed.replace(/\//gu, "\\").replace(/\\+/gu, "\\").replace(/\\+$/u, "").toLowerCase();
};

const ancestorKey = (identity: WindowPreviewProcessIdentity): string | undefined => {
  if (
    !Number.isSafeInteger(identity.processId) ||
    identity.processId <= 0 ||
    identity.processStartTimeMs === undefined ||
    !Number.isFinite(identity.processStartTimeMs) ||
    identity.processStartTimeMs <= 0
  ) {
    return undefined;
  }
  return `${identity.processId}:${identity.processStartTimeMs}`;
};

export const isWindowPreviewReplacement = (
  previous: WindowPreviewProcessLineage,
  candidate: {
    readonly processPath: string;
    readonly processStartTimeMs?: number;
    readonly ancestors: ReadonlyArray<WindowPreviewProcessIdentity>;
  },
): boolean => {
  const previousPath = normalizeWindowPreviewProcessPath(previous.processPath);
  if (previousPath.length === 0) return false;
  if (previousPath !== normalizeWindowPreviewProcessPath(candidate.processPath)) return false;
  if (
    previous.processStartTimeMs !== undefined &&
    candidate.processStartTimeMs !== undefined &&
    previous.processStartTimeMs === candidate.processStartTimeMs
  ) {
    return false;
  }
  const previousAncestors = new Set<string>();
  for (const ancestor of previous.ancestors.slice(0, WINDOW_PREVIEW_REPLACEMENT_ANCESTOR_DEPTH)) {
    const key = ancestorKey(ancestor);
    if (key !== undefined) previousAncestors.add(key);
  }
  if (previousAncestors.size === 0) return false;
  return candidate.ancestors
    .slice(0, WINDOW_PREVIEW_REPLACEMENT_ANCESTOR_DEPTH)
    .some((ancestor) => {
      const key = ancestorKey(ancestor);
      return key !== undefined && previousAncestors.has(key);
    });
};

export const classifyWindowPreviewReplacements = (
  previous: WindowPreviewProcessLineage,
  candidates: ReadonlyArray<WindowPreviewReplacementCandidate>,
): WindowPreviewReplacementMatch => {
  const matched = candidates.filter((candidate) => isWindowPreviewReplacement(previous, candidate));
  if (matched.length === 0) return { _tag: "none" };
  if (matched.length > 1)
    return { _tag: "ambiguous", keys: matched.map((candidate) => candidate.key) };
  return { _tag: "match", key: matched[0]!.key };
};

export const parseWindowsProcessParentTable = (raw: string): ReadonlyMap<number, number> => {
  const parents = new Map<number, number>();
  for (const line of raw.split(/\r?\n/gu)) {
    const match = /^\s*(\d+)[\s,]+(\d+)\s*$/u.exec(line);
    if (match === null) continue;
    const processId = Number(match[1]);
    const parentProcessId = Number(match[2]);
    if (
      Number.isSafeInteger(processId) &&
      processId > 0 &&
      Number.isSafeInteger(parentProcessId) &&
      parentProcessId >= 0
    ) {
      parents.set(processId, parentProcessId);
    }
  }
  return parents;
};

export const collectWindowsProcessAncestorIds = (
  parents: ReadonlyMap<number, number>,
  processId: number,
  limit = 16,
): ReadonlyArray<number> => {
  const ancestors: Array<number> = [];
  const seen = new Set<number>([processId]);
  let current = processId;
  while (ancestors.length < limit) {
    const parent = parents.get(current);
    if (parent === undefined || parent <= 0 || seen.has(parent)) break;
    seen.add(parent);
    ancestors.push(parent);
    current = parent;
  }
  return ancestors;
};
