import { CircleIcon } from "lucide-react";
import { useGT } from "gt-react";
import { useEffect, useState } from "react";

import { cn } from "~/lib/utils";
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

export function WindowPreviewRecordingButton() {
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
      if (!next.active) setOpen(false);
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

  if (!bridge) return null;

  const controlling = state.active && state.controlActive;
  const stopSharing = () => {
    setOpen(false);
    void bridge.stopSharing().catch(() => {});
  };
  const forgetWindow = () => {
    setOpen(false);
    void bridge.forgetWindow().catch(() => {});
  };

  return (
    <Popover open={open && state.active} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            disabled={!state.active}
            aria-label={gt`Record remote control`}
            title={gt`Record remote control`}
            data-window-preview-record
            className="relative [-webkit-app-region:no-drag]"
          >
            <span
              className={cn(
                "inline-flex size-6 items-center justify-center rounded-md",
                controlling
                  ? "bg-destructive/10 text-destructive motion-safe:animate-pulse"
                  : "text-muted-foreground",
              )}
            >
              <CircleIcon
                aria-hidden
                className={cn("size-3.5 fill-current", !controlling && "opacity-60")}
              />
            </span>
          </Button>
        }
      />
      <PopoverContent side="bottom" align="end" width="sm" sideOffset={6}>
        <div className="flex flex-col gap-3">
          <div className="flex items-start gap-2.5">
            <span
              className={cn(
                "mt-1 inline-flex size-2.5 shrink-0 rounded-full",
                controlling ? "bg-destructive" : "bg-muted-foreground/50",
              )}
              aria-hidden
            />
            <div className="min-w-0">
              <PopoverTitle>{gt`Recording`}</PopoverTitle>
              <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
                {controlling
                  ? gt`Recording is not available yet. This remote-control session will not save a video.`
                  : gt`Remote control has ended. You can still stop sharing or forget this window.`}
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
