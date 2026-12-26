import {
  AuthSessionId,
  type DesktopWindowPreviewState,
  type EnvironmentId,
} from "@aicodev/contracts";
import { usePrimaryEnvironment } from "~/state/environments";
import { authEnvironment } from "~/state/auth";
import { useAtomCommand } from "../../state/use-atom-command";
import { useGT } from "gt-react";
import { useEffect, useState } from "react";

import { cn } from "~/lib/utils";
import { Button } from "../ui/button";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "../ui/popover";

const INACTIVE_STATE: DesktopWindowPreviewState = {
  active: false,
  controlActive: false,
  title: "",
};

/** Countdown text for the running view or control lease, or null before the host reports one. */
export function formatWindowPreviewRemaining(
  expires: number | undefined,
  now: number,
): string | null {
  if (expires === undefined || !Number.isFinite(expires) || expires <= 0) return null;
  const totalSeconds = Math.max(0, Math.ceil((expires - now) / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes)}:${String(seconds).padStart(2, "0")}`;
}

/**
 * The revoke-client API takes an auth session id. The desktop host records the
 * viewer's session id as `device`, so disconnecting revokes that session.
 */
export function windowPreviewDisconnectRequest(
  environmentId: EnvironmentId,
  viewerSessionId: string,
): {
  readonly environmentId: EnvironmentId;
  readonly input: { readonly sessionId: AuthSessionId };
} {
  return { environmentId, input: { sessionId: AuthSessionId.make(viewerSessionId) } };
}

/** The desktop host joins the viewer label and project title with " · ". */
export function splitWindowPreviewViewer(viewer: string): {
  readonly viewer: string;
  readonly project: string | undefined;
} {
  const separator = viewer.lastIndexOf(" · ");
  if (separator <= 0 || separator >= viewer.length - 3) return { viewer, project: undefined };
  return { viewer: viewer.slice(0, separator), project: viewer.slice(separator + 3) };
}

export interface WindowPreviewControlActions {
  readonly onRevokeControl?: () => void;
  readonly onStopSharing: () => void;
  readonly onForgetWindow: () => void;
  readonly onDisconnectDevice?: (viewerSessionId: string) => void;
}

export interface WindowPreviewControlStatusPopoverProps extends WindowPreviewControlActions {
  readonly state: DesktopWindowPreviewState;
  readonly now: number;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}

export function WindowPreviewControlStatus() {
  const environment = usePrimaryEnvironment();
  const revoke = useAtomCommand(authEnvironment.revokeClient);
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<DesktopWindowPreviewState>(INACTIVE_STATE);
  const bridge = typeof window === "undefined" ? undefined : window.desktopBridge?.windowPreview;

  // Synchronizes the button with the desktop host's window preview status.
  // oxlint-disable-next-line aicodev/no-unreasoned-state-sync -- External Electron bridge subscription.
  useEffect(() => {
    if (!bridge) return;
    let current = true;
    const update = (next: DesktopWindowPreviewState) => {
      if (!current) return;
      setState(next);
      if (!next.active || (!next.viewer && !next.controlActive)) setOpen(false);
    };
    const unsubscribe = bridge.onStateChange(update);
    void bridge
      .getState()
      .then(update)
      .catch(() => {});
    return () => {
      current = false;
      unsubscribe();
    };
  }, [bridge]);

  const [now, setNow] = useState(Date.now);
  // oxlint-disable-next-line aicodev/no-unreasoned-state-sync -- show the running lease only while the popover is visible
  useEffect(() => {
    if (!open) return;

    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [open]);
  if (!bridge || !(state.active && (state.controlActive || Boolean(state.viewer)))) return null;

  return (
    <WindowPreviewControlStatusPopover
      state={state}
      now={now}
      open={open}
      onOpenChange={(value) => {
        setNow(Date.now());
        setOpen(value);
      }}
      {...(bridge.revokeControl ? { onRevokeControl: () => void bridge.revokeControl?.() } : {})}
      onStopSharing={() => void bridge.stopSharing().catch(() => {})}
      onForgetWindow={() => void bridge.forgetWindow().catch(() => {})}
      {...(environment === null
        ? {}
        : {
            onDisconnectDevice: (viewerSessionId: string) => {
              void revoke(
                windowPreviewDisconnectRequest(environment.environmentId, viewerSessionId),
              );
            },
          })}
    />
  );
}

/**
 * Presentational popover: the container feeds it the desktop host state and
 * actions, so pairing each action with its impact copy can be tested directly.
 */
export function WindowPreviewControlStatusPopover({
  state,
  now,
  open,
  onOpenChange,
  onRevokeControl,
  onStopSharing,
  onForgetWindow,
  onDisconnectDevice,
}: WindowPreviewControlStatusPopoverProps) {
  const gt = useGT();
  const controlling = state.active && state.controlActive;
  if (!(controlling || (state.active && state.viewer))) return null;

  const label = controlling ? gt`Remote control active` : gt`Sharing window`;
  const remaining = formatWindowPreviewRemaining(state.expires, now);
  const hasDetails = Boolean(state.viewer || state.title || state.route || remaining !== null);
  const viewerInfo = state.viewer ? splitWindowPreviewViewer(state.viewer) : undefined;

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger
        render={
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-label={label}
            title={label}
            data-window-preview-control
            className="shrink-0 [-webkit-app-region:no-drag]"
          >
            <span className="inline-flex size-2 shrink-0 rounded-full bg-destructive" aria-hidden />
            <span className="text-xs font-medium">{label}</span>
          </Button>
        }
      />
      <PopoverContent side="bottom" align="end" width="md" sideOffset={6}>
        <div className="flex flex-col gap-3">
          <div className="flex items-start gap-2.5">
            <span
              className="mt-1 inline-flex size-2.5 shrink-0 rounded-full bg-destructive"
              aria-hidden
            />
            <div className="min-w-0">
              <PopoverTitle>{label}</PopoverTitle>
              <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
                {controlling
                  ? gt`Another device is controlling a window on this computer.`
                  : gt`Viewing only`}
              </p>
            </div>
          </div>
          {hasDetails ? (
            <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 rounded-lg border border-border/60 bg-muted/20 px-2.5 py-2 text-xs leading-relaxed">
              {viewerInfo ? (
                <>
                  <dt className="text-muted-foreground">{gt`Viewer`}</dt>
                  <dd className="min-w-0 break-words">{viewerInfo.viewer}</dd>
                  {viewerInfo.project ? (
                    <>
                      <dt className="text-muted-foreground">{gt`Project`}</dt>
                      <dd className="min-w-0 break-words">{viewerInfo.project}</dd>
                    </>
                  ) : null}
                </>
              ) : null}
              {state.title ? (
                <div className="contents">
                  <dt className="text-muted-foreground">{gt`Window`}</dt>
                  <dd className="min-w-0 break-words">{state.title}</dd>
                </div>
              ) : null}
              {state.route ? (
                <div className="contents">
                  <dt className="text-muted-foreground">{gt`Route`}</dt>
                  <dd className="min-w-0 break-words font-mono text-2xs">{state.route}</dd>
                </div>
              ) : null}
              {remaining !== null ? (
                <div className="contents">
                  <dt className="text-muted-foreground">{gt`Time left`}</dt>
                  <dd className="tabular-nums">{remaining}</dd>
                </div>
              ) : null}
            </dl>
          ) : null}
          <WindowPreviewActions
            controlling={controlling}
            device={state.device}
            onRequestClose={() => onOpenChange(false)}
            {...(onRevokeControl === undefined ? {} : { onRevokeControl })}
            onStopSharing={onStopSharing}
            onForgetWindow={onForgetWindow}
            {...(onDisconnectDevice === undefined ? {} : { onDisconnectDevice })}
          />
        </div>
      </PopoverContent>
    </Popover>
  );
}

function WindowPreviewActions({
  controlling,
  device,
  onRevokeControl,
  onStopSharing,
  onForgetWindow,
  onDisconnectDevice,
  onRequestClose,
}: {
  readonly controlling: boolean;
  readonly device: string | undefined;
  readonly onRevokeControl?: () => void;
  readonly onStopSharing: () => void;
  readonly onForgetWindow: () => void;
  readonly onDisconnectDevice?: (viewerSessionId: string) => void;
  readonly onRequestClose: () => void;
}) {
  const gt = useGT();
  const [pending, setPending] = useState<"stop-sharing" | "forget-window" | null>(null);
  return (
    <div className="flex flex-col divide-y divide-border/60 border-t border-border/70">
      {controlling && onRevokeControl ? (
        <div className="flex flex-col items-start gap-1.5 py-2 first:pt-0">
          <Button
            type="button"
            variant="outline"
            size="xs-multiline"
            className="max-w-full justify-start text-left"
            onClick={onRevokeControl}
          >
            {gt`Revoke control · keep viewing`}
          </Button>
          <p className="text-2xs leading-relaxed text-muted-foreground">
            {gt`Stops remote mouse and keyboard input. Viewing continues.`}
          </p>
        </div>
      ) : null}
      <PreviewAction
        label={gt`Stop sharing`}
        confirmLabel={gt`Confirm stop sharing`}
        impact={gt`Ends this preview for the viewer and closes the shared window on this computer.`}
        confirming={pending === "stop-sharing"}
        onAsk={() => setPending("stop-sharing")}
        onCancel={() => setPending(null)}
        onConfirm={() => {
          setPending(null);
          onRequestClose();
          onStopSharing();
        }}
      />
      <PreviewAction
        label={gt`Forget window`}
        confirmLabel={gt`Confirm forget window`}
        impact={gt`Ends sharing and forgets this window's approval. The next preview asks for approval again.`}
        confirming={pending === "forget-window"}
        onAsk={() => setPending("forget-window")}
        onCancel={() => setPending(null)}
        onConfirm={() => {
          setPending(null);
          onRequestClose();
          onForgetWindow();
        }}
      />
      {device && onDisconnectDevice ? (
        <RevokeDevice
          id={device}
          onDisconnect={onDisconnectDevice}
          onRequestClose={onRequestClose}
        />
      ) : null}
    </div>
  );
}

function PreviewAction({
  label,
  confirmLabel,
  impact,
  confirming,
  onAsk,
  onCancel,
  onConfirm,
}: {
  readonly label: string;
  readonly confirmLabel: string;
  readonly impact: string;
  readonly confirming: boolean;
  readonly onAsk: () => void;
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
}) {
  const gt = useGT();
  return (
    <div
      className="flex flex-col items-start gap-1.5 py-2 first:pt-0 last:pb-0"
      data-preview-confirming={confirming || undefined}
    >
      <div className="flex flex-wrap items-center gap-1.5">
        {confirming ? (
          <>
            <Button type="button" variant="destructive" size="xs" onClick={onConfirm}>
              {confirmLabel}
            </Button>
            <Button type="button" variant="ghost" size="xs" onClick={onCancel}>
              {gt`Cancel`}
            </Button>
          </>
        ) : (
          <Button
            type="button"
            variant="outline"
            size="xs-multiline"
            className="max-w-full justify-start text-left"
            onClick={onAsk}
          >
            {label}
          </Button>
        )}
      </div>
      <p
        className={cn(
          "text-2xs leading-relaxed",
          confirming ? "text-warning" : "text-muted-foreground",
        )}
      >
        {impact}
      </p>
    </div>
  );
}

function RevokeDevice({
  id,
  onDisconnect,
  onRequestClose,
}: {
  readonly id: string;
  readonly onDisconnect: (viewerSessionId: string) => void;
  readonly onRequestClose: () => void;
}) {
  const gt = useGT();
  const [confirming, setConfirming] = useState(false);
  return (
    <PreviewAction
      label={gt`Disconnect this device (revoke its session)`}
      confirmLabel={gt`Confirm disconnect`}
      impact={gt`Revokes this viewer's session in this environment. Other devices stay connected; an AICodev Connect device is unlinked as a whole.`}
      confirming={confirming}
      onAsk={() => setConfirming(true)}
      onCancel={() => setConfirming(false)}
      onConfirm={() => {
        setConfirming(false);
        onDisconnect(id);
        onRequestClose();
      }}
    />
  );
}
