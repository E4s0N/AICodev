import {
  AuthAccessReadScope,
  AuthAccessWriteScope,
  AuthDesktopPreviewViewScope,
  AuthDesktopPreviewControlScope,
  AuthDesktopPreviewLaunchScope,
  AuthDiagnosticsReadScope,
  AuthEnvironmentMaintainScope,
  type AuthEnvironmentScope,
  AuthFilesystemReadScope,
  AuthFilesystemWriteScope,
  type AuthGrantScope,
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthPreviewOperateScope,
  AuthProvidersManageScope,
  AuthRelayReadScope,
  AuthRelayConfigureScope,
  AuthRelayWriteScope,
  AuthSettingsWriteScope,
  AuthSourceControlWriteScope,
  AuthTerminalOperateScope,
  AuthTerminalReadScope,
} from "@aicodev/contracts";
import { mSource, msg } from "gt-i18n";
import type { M } from "gt-i18n";

export const AUTH_SCOPE_OPTIONS: ReadonlyArray<{
  readonly scope: AuthGrantScope;
  readonly title: string;
  readonly description: string;
}> = [
  {
    scope: AuthOrchestrationReadScope,
    title: msg("View environment"),
    description: msg("Read threads, status, checkpoints, and configuration."),
  },
  {
    scope: AuthOrchestrationOperateScope,
    title: msg("Operate tasks"),
    description: msg("Start, update, and stop tasks."),
  },
  {
    scope: AuthSettingsWriteScope,
    title: msg("Change environment settings"),
    description: msg("Edit environment preferences and keybindings."),
  },
  {
    scope: AuthProvidersManageScope,
    title: msg("Manage providers"),
    description: msg("Configure, install, sign in to, and update providers and usage sources."),
  },
  {
    scope: AuthEnvironmentMaintainScope,
    title: msg("Maintain environment"),
    description: msg("Update the server and control environment processes."),
  },
  {
    scope: AuthPreviewOperateScope,
    title: msg("Control previews"),
    description: msg("Open browser previews and host browser automation."),
  },
  {
    scope: AuthDesktopPreviewViewScope,
    title: msg("View desktop windows"),
    description: msg("View a desktop window only after someone approves it on that computer."),
  },
  {
    scope: AuthDesktopPreviewControlScope,
    title: msg("Control desktop windows"),
    description: msg("Send mouse and keyboard input to the approved window."),
  },
  {
    scope: AuthDesktopPreviewLaunchScope,
    title: msg("Start project previews"),
    description: msg(
      "Run development scripts for a project when no window is available. Only allow trusted projects.",
    ),
  },
  {
    scope: AuthDiagnosticsReadScope,
    title: msg("View diagnostics and usage"),
    description: msg("Read process diagnostics, resource history, and usage totals."),
  },
  {
    scope: AuthTerminalReadScope,
    title: msg("View terminals"),
    description: msg("Read existing terminal output and status."),
  },
  {
    scope: AuthTerminalOperateScope,
    title: msg("Use terminals"),
    description: msg("Create terminals and send input to running shells."),
  },
  {
    scope: AuthSourceControlWriteScope,
    title: msg("Change source control"),
    description: msg("Commit, push, manage branches and repositories, and change pull requests."),
  },
  {
    scope: AuthFilesystemReadScope,
    title: msg("Read files"),
    description: msg("Browse host files, search workspaces, and inspect local changes."),
  },
  {
    scope: AuthFilesystemWriteScope,
    title: msg("Write files"),
    description: msg("Edit workspace files and save plans to disk."),
  },
  {
    scope: AuthAccessReadScope,
    title: msg("View access"),
    description: msg("Inspect pairing links and authorized clients."),
  },
  {
    scope: AuthAccessWriteScope,
    title: msg("Manage access"),
    description: msg("Issue and revoke credentials for other clients."),
  },
  {
    scope: AuthRelayReadScope,
    title: msg("View relay"),
    description: msg("Inspect managed relay connectivity."),
  },
  {
    scope: AuthRelayWriteScope,
    title: msg("Manage relay"),
    description: msg("Update relay preferences or unlink AICodev Connect."),
  },
  {
    scope: AuthRelayConfigureScope,
    title: msg("Configure relay (admin)"),
    description: msg(
      "Set up or replace AICodev Connect, including its trusted pairing credential issuer.",
    ),
  },
];

/** The desktop-preview capabilities, in the order pairing and permission summaries list them. */
const DesktopPreviewCapabilityScopes = [
  AuthDesktopPreviewViewScope,
  AuthDesktopPreviewControlScope,
  AuthDesktopPreviewLaunchScope,
] as const;
export type DesktopPreviewCapabilityScope =
  | typeof AuthDesktopPreviewViewScope
  | typeof AuthDesktopPreviewControlScope
  | typeof AuthDesktopPreviewLaunchScope;

const desktopPreviewCapabilityRequirements: Readonly<
  Record<DesktopPreviewCapabilityScope, ReadonlyArray<DesktopPreviewCapabilityScope>>
> = {
  [AuthDesktopPreviewViewScope]: [],
  [AuthDesktopPreviewControlScope]: [AuthDesktopPreviewViewScope],
  [AuthDesktopPreviewLaunchScope]: [],
};

export interface DesktopPreviewCapabilityStatus {
  readonly scope: DesktopPreviewCapabilityScope;
  /** Selected for a new pairing link, or granted to the current connection. */
  readonly included: boolean;
  /** The capability and its dependencies can be granted at all from the available scopes. */
  readonly available: boolean;
  /** Required capabilities that are not included. */
  readonly missingDependencies: ReadonlyArray<DesktopPreviewCapabilityScope>;
  /** terminal:operate is included; it also allows starting dev tasks, with a one-shot confirmation. */
  readonly legacyTerminalOperate: boolean;
}

/**
 * Summarizes View window, Control window, and Start dev task for pairing or session
 * permissions. `availableScopes` narrows availability for a pairing option; omit it
 * when evaluating the current connection's own grants.
 */
export function summarizeDesktopPreviewCapabilities(input: {
  readonly scopes: ReadonlyArray<AuthEnvironmentScope>;
  readonly availableScopes?: ReadonlyArray<AuthEnvironmentScope>;
}): ReadonlyArray<DesktopPreviewCapabilityStatus> {
  const included = new Set(input.scopes);
  const available =
    input.availableScopes === undefined ? undefined : new Set(input.availableScopes);
  const legacyTerminalOperate = included.has(AuthTerminalOperateScope);
  return DesktopPreviewCapabilityScopes.map((scope) => {
    const requirements = desktopPreviewCapabilityRequirements[scope];
    const missingDependencies = requirements.filter((dependency) => !included.has(dependency));
    const dependenciesAvailable =
      available === undefined ||
      requirements.every((dependency) => included.has(dependency) || available.has(dependency));
    return {
      scope,
      included: included.has(scope),
      available: (available === undefined || available.has(scope)) && dependenciesAvailable,
      missingDependencies,
      legacyTerminalOperate,
    };
  });
}

/**
 * Mirrors the terminal:operate/terminal:read pairing dependency for Control window:
 * choosing Control also selects View, and clearing View also clears Control.
 */
export function applyDesktopPreviewCapabilityDependencies(
  scopes: ReadonlyArray<AuthGrantScope>,
  change: { readonly scope: AuthGrantScope; readonly checked: boolean },
  availableScopes: ReadonlyArray<AuthEnvironmentScope> = scopes,
): ReadonlyArray<AuthGrantScope> {
  if (change.scope === AuthDesktopPreviewControlScope) {
    const others = scopes.filter((scope) => scope !== AuthDesktopPreviewControlScope);
    if (!change.checked) return others;
    const next = [...others, AuthDesktopPreviewControlScope];
    return availableScopes.includes(AuthDesktopPreviewViewScope) &&
      !next.includes(AuthDesktopPreviewViewScope)
      ? [...next, AuthDesktopPreviewViewScope]
      : next;
  }
  if (change.scope === AuthDesktopPreviewViewScope && !change.checked) {
    return scopes.filter(
      (scope) => scope !== AuthDesktopPreviewViewScope && scope !== AuthDesktopPreviewControlScope,
    );
  }
  return [...scopes];
}

/** Shown instead of the granted scopes while they are unknown, so every surface says the same thing. */
export function sessionPermissionsUnavailableMessage(
  input: {
    readonly connected: boolean;
    /** The check errored; the client retries it while connected. */
    readonly failed: boolean;
    /** The environment answered that this session is not signed in; retrying will not change that. */
    readonly rejected: boolean;
  },
  resolve: M = mSource,
): string {
  if (!input.connected)
    return resolve(msg("Connect to this environment to view this session’s permissions."));
  if (input.rejected)
    return resolve(msg("This environment did not accept your session. Reconnect to try again."));
  return input.failed
    ? resolve(msg("Could not verify your permissions. Retrying automatically."))
    : resolve(msg("Checking permissions…"));
}
