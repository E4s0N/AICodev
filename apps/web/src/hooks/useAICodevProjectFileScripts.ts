import {
  AICODEV_PROJECT_FILE_NAME,
  type EnvironmentId,
  type AICodevProjectFile,
  type AICodevProjectFileScript,
} from "@aicodev/contracts";
import { parseAICodevProjectFile } from "@aicodev/shared/aicodevProjectFile";

import { useProjectFileQuery } from "~/components/files/projectFilesQueryState";

const NO_SCRIPTS: ReadonlyArray<AICodevProjectFileScript> = [];

export interface AICodevProjectFileState {
  status: "loading" | "missing" | "invalid" | "valid";
  file: AICodevProjectFile | null;
  scripts: ReadonlyArray<AICodevProjectFileScript>;
  refresh: () => void;
}

export function useAICodevProjectFileState(
  environmentId: EnvironmentId,
  cwd: string | null,
): AICodevProjectFileState {
  const query = useProjectFileQuery(
    environmentId,
    cwd ?? "",
    AICODEV_PROJECT_FILE_NAME,
    cwd !== null,
  );
  const contents = query.data && !query.data.truncated ? query.data.contents : null;
  const isPending = query.isPending;
  const refresh = query.refresh;
  if (contents === null) {
    return {
      status: isPending ? "loading" : "missing",
      file: null,
      scripts: NO_SCRIPTS,
      refresh,
    } as const;
  }
  const file = parseAICodevProjectFile(contents);
  if (file === null) {
    return { status: "invalid", file: null, scripts: NO_SCRIPTS, refresh } as const;
  }
  return { status: "valid", file, scripts: file.scripts ?? NO_SCRIPTS, refresh } as const;
}
