import { resolveFilesystemReadAccess } from "@aicodev/client-runtime/state/filesystem";
import { isScratchProject } from "@aicodev/client-runtime/state/projects";
import type { EnvironmentProject } from "@aicodev/client-runtime/state/shell";
import type { ProjectReadFileResult } from "@aicodev/contracts";
import { DEFAULT_SERVER_SETTINGS, AICODEV_PROJECT_FILE_NAME } from "@aicodev/contracts";
import { resolveNewThreadEnvMode, resolveProjectSettings } from "@aicodev/shared/projectSettings";
import { parseAICodevProjectFile } from "@aicodev/shared/aicodevProjectFile";

import { useMessages } from "gt-react-native";

import { useEnvironmentServerConfig } from "../../state/entities";
import { useEnvironmentPresentation } from "../../state/presentation";
import { useProjectHasThreads } from "../../state/project-has-threads";
import { projectEnvironment } from "../../state/projects";
import { useEnvironmentQuery } from "../../state/query";
import { environmentSession } from "../../state/session";

/**
 * A project's new-task defaults: server settings merged with its aicodev.json. The
 * new-task flow and the home pending-drafts list both read the default
 * workspace mode here, so a draft that never picked one shows what it sends.
 * Every read is a shared per-environment or per-project atom.
 */
export function useNewTaskProjectDefaults(project: EnvironmentProject | null) {
  const m = useMessages();
  const serverConfig = useEnvironmentServerConfig(project?.environmentId ?? null);
  const isScratch =
    project !== null && isScratchProject(project, serverConfig?.scratchWorkspaceRoot);
  const hasWorkspace = project !== null && project.workspaceRoot !== "";
  const fileAccessSession = useEnvironmentQuery(
    hasWorkspace ? environmentSession.sessionStateAtom(project.environmentId) : null,
  );
  const fileEnvironment = useEnvironmentPresentation(project?.environmentId ?? null);
  const fileAccess = resolveFilesystemReadAccess(
    {
      isCatalogReady: fileEnvironment.isReady,
      connection: fileEnvironment.presentation?.connection ?? null,
      session: fileAccessSession.data,
      sessionError: fileAccessSession.error,
    },
    m,
  );
  const fileAccessPending = hasWorkspace && fileAccess.isPending;
  const aicodevProjectFileQuery = useEnvironmentQuery(
    fileAccess.canReadFiles && hasWorkspace
      ? projectEnvironment.readFile({
          environmentId: project.environmentId,
          input: {
            cwd: project.workspaceRoot,
            relativePath: AICODEV_PROJECT_FILE_NAME,
            allowMissing: true,
          },
        })
      : null,
  );
  const aicodevProjectFileData = aicodevProjectFileQuery.data as ProjectReadFileResult | null;
  const aicodevProjectFile =
    aicodevProjectFileData === null ||
    aicodevProjectFileData.exists === false ||
    aicodevProjectFileData.truncated
      ? null
      : parseAICodevProjectFile(aicodevProjectFileData.contents);
  const projectSettings = resolveProjectSettings(
    serverConfig?.settings ?? DEFAULT_SERVER_SETTINGS,
    project?.id ?? null,
    project,
    aicodevProjectFile,
  );
  const projectHasThreads = useProjectHasThreads(project);
  const defaultWorkspaceMode = isScratch
    ? "local"
    : resolveNewThreadEnvMode({
        projectSettings,
        workspaceRoot: project?.workspaceRoot ?? null,
        newProjectsRoot: serverConfig?.newProjectsRoot,
        projectHasThreads,
      });
  // While aicodev.json loads, the environment default is provisional; aicodev.json may replace it.
  const defaultWorkspaceModeSettled =
    projectSettings.sources.defaultThreadEnvMode !== "environment" ||
    (!aicodevProjectFileQuery.isPending && !fileAccessPending);
  return {
    serverConfig,
    isScratch,
    projectSettings,
    defaultWorkspaceMode,
    defaultWorkspaceModeSettled,
  };
}
