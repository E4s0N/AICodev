import { useGT } from "gt-react";
import { useEffect, useState } from "react";

import { Button } from "../ui/button";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "../ui/popover";

interface WindowPreviewState {
  readonly active: boolean;
  readonly controlActive: boolean;
  readonly title: string;
}

const INACTIVE_STATE: WindowPreviewState = {
  active: false,
  controlActive: false,
  title: "",
};

export function WindowPreviewControlStatus() {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<WindowPreviewState>(INACTIVE_STATE);
  const bridge = typeof window === "undefined" ? undefined : window.desktopBridge?.windowPreview;

  // Synchronizes the button with the desktop host's window preview status.
  // oxlint-disable-next-line aicodev/no-unreasoned-state-sync -- External Electron bridge subscription.
  useEffect(() => {
    if (!bridge) return;
    let current = true;
    const update = (next: WindowPreviewState) => {
      if (!current) return;
      setState(next);
      if (!next.active || !next.controlActive) setOpen(false);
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

  const controlling = state.active && state.controlActive;
  if (!bridge || !controlling) return null;

  const stopSharing = () => {
    setOpen(false);
    void bridge.stopSharing().catch(() => {});
  };
  const forgetWindow = () => {
    setOpen(false);
    void bridge.forgetWindow().catch(() => {});
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-label={gt`Remote control active`}
            title={gt`Remote control active`}
            data-window-preview-control
            className="shrink-0 [-webkit-app-region:no-drag]"
          >
            <span className="relative inline-flex size-2 shrink-0" aria-hidden>
              <span className="absolute inline-flex size-full rounded-full bg-destructive opacity-50 motion-safe:animate-ping" />
              <span className="relative inline-flex size-2 rounded-full bg-destructive" />
            </span>
            <span className="text-xs font-medium">{gt`Remote control active`}</span>
          </Button>
        }
      />
      <PopoverContent side="bottom" align="end" width="sm" sideOffset={6}>
        <div className="flex flex-col gap-3">
          <div className="flex items-start gap-2.5">
            <span
              className="mt-1 inline-flex size-2.5 shrink-0 rounded-full bg-destructive"
              aria-hidden
            />
            <div className="min-w-0">
              <PopoverTitle>{gt`Remote control active`}</PopoverTitle>
              <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
                {gt`Another device is controlling a window on this computer.`}
              </p>
            </div>
          </div>
          {state.title ? (
            <p className="truncate text-xs text-muted-foreground">{state.title}</p>
          ) : null}
          <div className="flex flex-wrap gap-2 border-t border-border pt-3">
            <Button type="button" variant="outline" size="sm" onClick={stopSharing}>
              {gt`Stop sharing`}
            </Button>
            <Button type="button" variant="ghost" size="sm" onClick={forgetWindow}>
              {gt`Forget window`}
            </Button>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}
