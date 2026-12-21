import {
  AICODEV_PROJECT_FILE_NAME,
  type EnvironmentId,
  type ProjectReadFileResult,
  type AICodevProjectFile,
} from "@aicodev/contracts";
import { parseAICodevProjectFile } from "@aicodev/shared/aicodevProjectFile";
import { executeAtomQuery } from "@aicodev/client-runtime/state/runtime";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";

import {
  getProjectFileQueryAtom,
  resolveProjectFileQueryData,
} from "~/components/files/projectFilesQueryState";
import { appAtomRegistry } from "~/rpc/atomRegistry";

function interpretProjectFile(
  environmentId: EnvironmentId,
  workspaceRoot: string,
  relativePath: string,
  result: ProjectReadFileResult | null,
): AICodevProjectFile | null {
  const data = resolveProjectFileQueryData(environmentId, workspaceRoot, relativePath, result);
  return data === null || data.exists === false || data.truncated
    ? null
    : parseAICodevProjectFile(data.contents);
}

// Matches the destination read bound used when a draft changes project or machine.
const REFRESH_WAIT_MS = 5_000;

export async function readAICodevProjectFile(
  environmentId: EnvironmentId,
  workspaceRoot: string,
  signal?: AbortSignal,
): Promise<AICodevProjectFile | null> {
  const relativePath = AICODEV_PROJECT_FILE_NAME;
  const query = getProjectFileQueryAtom(environmentId, workspaceRoot, relativePath);
  // A refresh that fails, or stalls on a reconnecting host, keeps the last file read.
  const lastRead = Option.getOrNull(AsyncResult.value(appAtomRegistry.get(query)));
  const refreshWait = AbortSignal.timeout(REFRESH_WAIT_MS);
  const result = await executeAtomQuery(appAtomRegistry, query, {
    reportDefect: false,
    reportFailure: false,
    signal:
      lastRead === null ? signal : AbortSignal.any(signal ? [signal, refreshWait] : [refreshWait]),
  });
  return interpretProjectFile(
    environmentId,
    workspaceRoot,
    relativePath,
    result._tag === "Success" ? result.value : lastRead,
  );
}

/** The project's settled config, or `undefined` while none has loaded or a refresh is in flight. */
export function peekAICodevProjectFile(
  environmentId: EnvironmentId,
  workspaceRoot: string,
): AICodevProjectFile | null | undefined {
  const relativePath = AICODEV_PROJECT_FILE_NAME;
  const result = appAtomRegistry.get(
    getProjectFileQueryAtom(environmentId, workspaceRoot, relativePath),
  );
  if (!AsyncResult.isSuccess(result) || result.waiting) return undefined;
  return interpretProjectFile(environmentId, workspaceRoot, relativePath, result.value);
}
