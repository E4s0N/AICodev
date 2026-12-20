import {
  AICODEV_PROJECT_FILE_NAME,
  T3_PROJECT_FILE_NAME,
  type EnvironmentId,
  type T3ProjectFile,
  type T3ProjectFileScript,
} from "@aicodev/contracts";
import { parseT3ProjectFile } from "@aicodev/shared/t3ProjectFile";

import { useProjectFileQuery } from "~/components/files/projectFilesQueryState";

const NO_SCRIPTS: ReadonlyArray<T3ProjectFileScript> = [];

export interface T3ProjectFileState {
  status: "loading" | "missing" | "invalid" | "valid";
  file: T3ProjectFile | null;
  scripts: ReadonlyArray<T3ProjectFileScript>;
  refresh: () => void;
}

export function useT3ProjectFileState(
  environmentId: EnvironmentId,
  cwd: string | null,
): T3ProjectFileState {
  const primary = useProjectFileQuery(
    environmentId,
    cwd ?? "",
    AICODEV_PROJECT_FILE_NAME,
    cwd !== null,
  );
  const tryLegacy =
    cwd !== null && !primary.isPending && primary.data === null && primary.readError === null;
  const legacy = useProjectFileQuery(environmentId, cwd ?? "", T3_PROJECT_FILE_NAME, tryLegacy);
  const query = primary.data !== null || !tryLegacy ? primary : legacy;
  const contents = query.data && !query.data.truncated ? query.data.contents : null;
  const isPending = query.isPending;
  const refresh = () => {
    primary.refresh();
    legacy.refresh();
  };
  if (contents === null) {
    return {
      status: isPending ? "loading" : "missing",
      file: null,
      scripts: NO_SCRIPTS,
      refresh,
    } as const;
  }
  const file = parseT3ProjectFile(contents);
  if (file === null) {
    return { status: "invalid", file: null, scripts: NO_SCRIPTS, refresh } as const;
  }
  return { status: "valid", file, scripts: file.scripts ?? NO_SCRIPTS, refresh } as const;
}
