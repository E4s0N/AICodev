import {
  PROJECT_FILE_NAMES,
  type EnvironmentId,
  type ProjectReadFileResult,
  type T3ProjectFile,
} from "@aicodev/contracts";
import { parseT3ProjectFile } from "@aicodev/shared/t3ProjectFile";
import { executeAtomQuery } from "@aicodev/client-runtime/state/runtime";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";

import {
  getProjectFileQueryAtom,
  resolveProjectFileQueryData,
} from "~/components/files/projectFilesQueryState";
import { appAtomRegistry } from "~/rpc/atomRegistry";

type ResolvedProjectFile =
  | { readonly status: "missing" }
  | { readonly status: "present"; readonly file: T3ProjectFile | null };

function interpretProjectFile(
  environmentId: EnvironmentId,
  workspaceRoot: string,
  relativePath: string,
  result: ProjectReadFileResult | null,
): ResolvedProjectFile {
  const data = resolveProjectFileQueryData(environmentId, workspaceRoot, relativePath, result);
  if (data === null || data.exists === false) return { status: "missing" };
  return {
    status: "present",
    file: data.truncated ? null : parseT3ProjectFile(data.contents),
  };
}

// Matches the destination read bound used when a draft changes project or machine.
const REFRESH_WAIT_MS = 5_000;

export async function readT3ProjectFile(
  environmentId: EnvironmentId,
  workspaceRoot: string,
  signal?: AbortSignal,
): Promise<T3ProjectFile | null> {
  for (const relativePath of PROJECT_FILE_NAMES) {
    const query = getProjectFileQueryAtom(environmentId, workspaceRoot, relativePath);
    // A refresh that fails, or stalls on a reconnecting host, keeps the last file read.
    const lastRead = Option.getOrNull(AsyncResult.value(appAtomRegistry.get(query)));
    const refreshWait = AbortSignal.timeout(REFRESH_WAIT_MS);
    const result = await executeAtomQuery(appAtomRegistry, query, {
      reportDefect: false,
      reportFailure: false,
      signal:
        lastRead === null
          ? signal
          : AbortSignal.any(signal ? [signal, refreshWait] : [refreshWait]),
    });
    const resolved = interpretProjectFile(
      environmentId,
      workspaceRoot,
      relativePath,
      result._tag === "Success" ? result.value : lastRead,
    );
    if (resolved.status === "present") return resolved.file;
  }
  return null;
}

/** The project's settled config, or `undefined` while none has loaded or a refresh is in flight. */
export function peekT3ProjectFile(
  environmentId: EnvironmentId,
  workspaceRoot: string,
): T3ProjectFile | null | undefined {
  for (const relativePath of PROJECT_FILE_NAMES) {
    const result = appAtomRegistry.get(
      getProjectFileQueryAtom(environmentId, workspaceRoot, relativePath),
    );
    if (!AsyncResult.isSuccess(result) || result.waiting) return undefined;
    const resolved = interpretProjectFile(environmentId, workspaceRoot, relativePath, result.value);
    if (resolved.status === "present") return resolved.file;
  }
  return null;
}
