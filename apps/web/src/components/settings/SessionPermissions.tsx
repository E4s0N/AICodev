import {
  AuthDesktopPreviewControlScope,
  AuthDesktopPreviewLaunchScope,
  AuthDesktopPreviewViewScope,
  type AuthEnvironmentScope,
  type EnvironmentId,
  sessionGrantsScope,
} from "@aicodev/contracts";
import {
  AUTH_SCOPE_OPTIONS,
  sessionPermissionsUnavailableMessage,
  summarizeDesktopPreviewCapabilities,
} from "@aicodev/shared/authScopeOptions";
import { T, useGT, useMessages } from "gt-react";
import { useEnvironmentSessionState } from "~/state/session";
import { Badge } from "../ui/badge";

/**
 * Lists View window, Control window, and Start dev task with their risks and
 * dependencies. Pairing evaluates the option being created; session permissions
 * evaluate what this connection currently holds.
 */
export function WindowPreviewCapabilitySummary({
  mode,
  scopes,
  availableScopes,
}: {
  readonly mode: "pairing" | "session";
  readonly scopes: ReadonlyArray<AuthEnvironmentScope>;
  readonly availableScopes?: ReadonlyArray<AuthEnvironmentScope>;
}) {
  const gt = useGT();
  const capabilities = summarizeDesktopPreviewCapabilities({
    scopes,
    ...(availableScopes === undefined ? {} : { availableScopes }),
  });
  const viewIncluded = capabilities.some(
    (capability) => capability.scope === AuthDesktopPreviewViewScope && capability.included,
  );
  const viewAvailable = capabilities.some(
    (capability) => capability.scope === AuthDesktopPreviewViewScope && capability.available,
  );
  return (
    <section
      aria-label={gt`Window preview capabilities`}
      data-window-preview-capabilities
      className="space-y-2.5 rounded-lg border border-border/60 bg-muted/20 p-3"
    >
      <div className="space-y-1">
        <h3 className="text-xs font-medium text-foreground">
          <T>Window preview capabilities</T>
        </h3>
        <p className="text-2xs leading-relaxed text-muted-foreground">
          <T>
            Viewing and control are approved on this computer for each window. Start dev task is an
            explicit opt-in.
          </T>
        </p>
      </div>
      <ul className="space-y-2.5">
        {capabilities.map((capability) => {
          const isControl = capability.scope === AuthDesktopPreviewControlScope;
          const isLaunch = capability.scope === AuthDesktopPreviewLaunchScope;
          const legacyLaunch = isLaunch && capability.legacyTerminalOperate && !capability.included;
          const state = capability.included
            ? "included"
            : legacyLaunch
              ? "legacy"
              : capability.available
                ? "not-included"
                : "unavailable";
          const name =
            capability.scope === AuthDesktopPreviewViewScope
              ? gt`View window`
              : isControl
                ? gt`Control window`
                : gt`Start dev task`;
          const risk =
            capability.scope === AuthDesktopPreviewViewScope
              ? gt`Lets this device see a desktop window after someone on this computer approves it.`
              : isControl
                ? gt`Lets this device send mouse and keyboard input to the approved window.`
                : gt`Lets this device run a project's development script on this computer when no window is available. Only allow trusted projects.`;
          const badgeLabel =
            state === "included"
              ? mode === "pairing"
                ? gt`Included`
                : gt`Allowed`
              : state === "unavailable"
                ? gt`Unavailable`
                : state === "legacy"
                  ? gt`Via terminal:operate`
                  : mode === "pairing"
                    ? gt`Not included`
                    : gt`Not granted`;
          const badgeVariant =
            state === "included" ? "success" : state === "legacy" ? "warning" : "outline";
          return (
            <li
              key={capability.scope}
              data-preview-capability={capability.scope}
              data-preview-capability-state={state}
              className="space-y-1"
            >
              <div className="flex flex-wrap items-start justify-between gap-x-2 gap-y-1">
                <p className="flex min-w-0 flex-wrap items-baseline gap-x-1.5 gap-y-0.5 text-xs font-medium text-foreground">
                  <span>{name}</span>
                  <code className="font-mono text-2xs font-normal text-muted-foreground">
                    {capability.scope}
                  </code>
                </p>
                <Badge size="sm" variant={badgeVariant}>
                  {badgeLabel}
                </Badge>
              </div>
              <p className="text-2xs leading-relaxed text-muted-foreground">{risk}</p>
              {isControl ? (
                <p className="text-2xs leading-relaxed text-muted-foreground">
                  <T>Requires View window.</T>
                </p>
              ) : null}
              {isControl && capability.included && !viewIncluded && capability.available ? (
                <p className="text-2xs leading-relaxed text-warning">
                  {mode === "pairing"
                    ? gt`Select View window too. Control window cannot be used without it.`
                    : gt`View window is not granted, so Control window cannot be used.`}
                </p>
              ) : null}
              {isControl && !capability.available ? (
                <p className="text-2xs leading-relaxed text-warning">
                  {viewAvailable ? (
                    <T>This connection cannot grant Control window.</T>
                  ) : (
                    <T>View window is unavailable, so Control window cannot be granted.</T>
                  )}
                </p>
              ) : null}
              {isLaunch && legacyLaunch ? (
                <p className="text-2xs leading-relaxed text-warning">
                  {mode === "pairing"
                    ? gt`terminal:operate is selected, so this device can start dev tasks. The desktop asks once before each run.`
                    : gt`terminal:operate is granted, so this device can start dev tasks. The desktop asks once before each run.`}
                </p>
              ) : null}
              {isLaunch && !legacyLaunch ? (
                <p className="text-2xs leading-relaxed text-muted-foreground">
                  <T>
                    Explicit opt-in: not in the Read only or Standard presets. Legacy
                    terminal:operate also allows starting dev tasks, with a one-shot confirmation on
                    this computer.
                  </T>
                </p>
              ) : null}
              {!capability.included && !capability.available && !isControl && !legacyLaunch ? (
                <p className="text-2xs leading-relaxed text-warning">
                  {mode === "pairing"
                    ? gt`Your current connection doesn't have this permission, so this link can't grant it.`
                    : gt`This connection doesn't have this permission.`}
                </p>
              ) : null}
              {isLaunch ? (
                <p className="text-2xs leading-relaxed text-muted-foreground">
                  <T>
                    Applies to every project in this environment; per-project launch grants are not
                    implemented yet.
                  </T>
                </p>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function SessionPermissions({
  environmentId,
  connected,
  routeContext = false,
}: {
  readonly environmentId: EnvironmentId;
  readonly connected: boolean;
  readonly routeContext?: boolean;
}) {
  const gt = useGT();
  const messages = useMessages();
  const session = useEnvironmentSessionState(environmentId);
  if (!(connected && !session.hasError && !session.isPending && session.data?.authenticated)) {
    return (
      <p className="py-3 text-xs text-muted-foreground">
        {sessionPermissionsUnavailableMessage(
          {
            connected,
            failed: session.hasError,
            rejected:
              !session.hasError && !session.isPending && session.data?.authenticated === false,
          },
          messages,
        )}
      </p>
    );
  }
  const grantedScopes = AUTH_SCOPE_OPTIONS.flatMap(({ scope }) =>
    sessionGrantsScope(session.data!, scope) ? [scope] : [],
  );
  return (
    <div className="space-y-3 py-3 text-xs">
      <p className="text-muted-foreground">
        {routeContext ? (
          <T>
            These permissions apply to your active route. Other routes may have different
            permissions.
          </T>
        ) : (
          <T>These permissions apply to this client’s current connection.</T>
        )}
      </p>
      <WindowPreviewCapabilitySummary mode="session" scopes={grantedScopes} />
      <div className="space-y-2">
        <h3 className="text-xs font-medium text-foreground">
          <T>All permissions</T>
        </h3>
        <ul className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
          {AUTH_SCOPE_OPTIONS.map(({ scope, title }) => (
            <li key={scope} className="flex items-start justify-between gap-3">
              <span>{messages(title)}</span>
              <span className="shrink-0 text-muted-foreground">
                {sessionGrantsScope(session.data!, scope)
                  ? gt({ context: "permission state" })`Allowed`
                  : gt`Not granted`}
              </span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
