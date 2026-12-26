import { RegistryContext } from "@effect/atom-react";
import { EnvironmentId, type DesktopWindowPreviewState } from "@aicodev/contracts";
import type { DesktopBridge } from "@aicodev/contracts";
import { useState } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { appAtomRegistry } from "../../rpc/atomRegistry";
import { act, render, stubGlobal } from "../../../test/render";
import {
  formatWindowPreviewRemaining,
  splitWindowPreviewViewer,
  WindowPreviewControlStatus,
  WindowPreviewControlStatusPopover,
  windowPreviewDisconnectRequest,
  type WindowPreviewControlActions,
} from "./WindowPreviewControlStatus";

const NOW = 1_700_000_000_000;

const state = {
  active: true,
  controlActive: false,
  title: "Demo App",
  viewer: "Pixel E2E · hello-world-go",
  device: "session-1",
  route: "relay",
} as const satisfies DesktopWindowPreviewState;

function PopoverHarness({
  preview,
  actions,
  now = NOW,
}: {
  readonly preview: DesktopWindowPreviewState;
  readonly actions: WindowPreviewControlActions;
  readonly now?: number;
}) {
  const [open, setOpen] = useState(false);
  return (
    <WindowPreviewControlStatusPopover
      state={preview}
      now={now}
      open={open}
      onOpenChange={setOpen}
      {...actions}
    />
  );
}

const actions = () => ({
  onRevokeControl: vi.fn(),
  onStopSharing: vi.fn(),
  onForgetWindow: vi.fn(),
  onDisconnectDevice: vi.fn(),
});

describe("WindowPreviewControlStatusPopover", () => {
  it("shows viewer, window, route, and time, with control actions only while controlling", async () => {
    const callbacks = actions();
    const viewing: DesktopWindowPreviewState = {
      ...state,
      controlActive: false,
      expires: NOW + 120_000,
    };
    await using screen = await render(<PopoverHarness preview={viewing} actions={callbacks} />);

    await userEvent.click(screen.getByRole("button", { name: "Sharing window" }));
    await expect.element(page.getByText("Viewing only")).toBeVisible();
    await expect.element(page.getByText("Pixel E2E")).toBeVisible();
    await expect.element(page.getByText("Project")).toBeVisible();
    await expect.element(page.getByText("hello-world-go")).toBeVisible();
    await expect.element(page.getByText("Demo App")).toBeVisible();
    await expect.element(page.getByText("relay")).toBeVisible();
    await expect.element(page.getByText("Time left")).toBeVisible();
    await expect.element(page.getByText("2:00")).toBeVisible();
    await expect
      .element(page.getByRole("button", { name: "Revoke control · keep viewing" }))
      .not.toBeInTheDocument();
    await expect.element(page.getByRole("button", { name: "Stop sharing" })).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Forget window" })).toBeVisible();
    await expect
      .element(page.getByRole("button", { name: "Disconnect this device (revoke its session)" }))
      .toBeVisible();

    await screen.rerender(
      <PopoverHarness preview={{ ...viewing, controlActive: true }} actions={callbacks} />,
    );
    await expect
      .element(screen.getByRole("button", { name: "Remote control active" }))
      .toBeVisible();
    await expect
      .element(page.getByText("Another device is controlling a window on this computer."))
      .toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Revoke control · keep viewing" }));
    expect(callbacks.onRevokeControl).toHaveBeenCalledTimes(1);
    await expect.element(page.getByText("hello-world-go")).toBeVisible();

    await screen.rerender(
      <PopoverHarness preview={{ ...viewing, controlActive: false }} actions={callbacks} />,
    );
    await expect.element(screen.getByRole("button", { name: "Sharing window" })).toBeVisible();
    await expect
      .element(page.getByRole("button", { name: "Revoke control · keep viewing" }))
      .not.toBeInTheDocument();
  });

  it("requires confirmation before stopping sharing or forgetting the window", async () => {
    const callbacks = actions();
    await using screen = await render(
      <PopoverHarness preview={{ ...state, controlActive: true }} actions={callbacks} />,
    );
    const trigger = () => screen.getByRole("button", { name: "Remote control active" });

    await userEvent.click(trigger());
    await userEvent.click(page.getByRole("button", { name: "Stop sharing" }));
    expect(callbacks.onStopSharing).not.toHaveBeenCalled();
    await expect
      .element(
        page.getByText(
          "Ends this preview for the viewer and closes the shared window on this computer.",
        ),
      )
      .toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Cancel" }));
    await expect
      .element(page.getByRole("button", { name: "Confirm stop sharing" }))
      .not.toBeInTheDocument();
    expect(callbacks.onStopSharing).not.toHaveBeenCalled();

    await userEvent.click(page.getByRole("button", { name: "Stop sharing" }));
    await userEvent.click(page.getByRole("button", { name: "Confirm stop sharing" }));
    expect(callbacks.onStopSharing).toHaveBeenCalledTimes(1);
    expect(callbacks.onForgetWindow).not.toHaveBeenCalled();
    await expect
      .element(page.getByRole("button", { name: "Confirm stop sharing" }))
      .not.toBeInTheDocument();

    await userEvent.click(trigger());
    await userEvent.click(page.getByRole("button", { name: "Forget window" }));
    expect(callbacks.onForgetWindow).not.toHaveBeenCalled();
    await expect
      .element(
        page.getByText(
          "Ends sharing and forgets this window's approval. The next preview asks for approval again.",
        ),
      )
      .toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Confirm forget window" }));
    expect(callbacks.onForgetWindow).toHaveBeenCalledTimes(1);
    expect(callbacks.onStopSharing).toHaveBeenCalledTimes(1);
  });

  it("disconnects the viewer by revoking its auth session after confirmation", async () => {
    const callbacks = actions();
    await using screen = await render(
      <PopoverHarness preview={{ ...state, controlActive: true }} actions={callbacks} />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Remote control active" }));
    await userEvent.click(
      page.getByRole("button", { name: "Disconnect this device (revoke its session)" }),
    );
    expect(callbacks.onDisconnectDevice).not.toHaveBeenCalled();
    await expect
      .element(
        page.getByText(
          "Revokes this viewer's session in this environment. Other devices stay connected; an AICodev Connect device is unlinked as a whole.",
        ),
      )
      .toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Cancel" }));
    expect(callbacks.onDisconnectDevice).not.toHaveBeenCalled();

    await userEvent.click(
      page.getByRole("button", { name: "Disconnect this device (revoke its session)" }),
    );
    await userEvent.click(page.getByRole("button", { name: "Confirm disconnect" }));
    expect(callbacks.onDisconnectDevice).toHaveBeenCalledWith("session-1");
    expect(callbacks.onStopSharing).not.toHaveBeenCalled();
    expect(callbacks.onForgetWindow).not.toHaveBeenCalled();
    await expect
      .element(page.getByRole("button", { name: "Confirm disconnect" }))
      .not.toBeInTheDocument();
  });
});

describe("WindowPreviewControlStatus", () => {
  it("drives the popover from the desktop bridge and closes it when sharing ends", async () => {
    let current: DesktopWindowPreviewState = {
      active: true,
      controlActive: false,
      title: "Demo App",
      viewer: "Pixel E2E",
      route: "relay",
    };
    const listeners = new Set<(next: DesktopWindowPreviewState) => void>();
    const bridge = {
      getState: vi.fn(async () => current),
      onStateChange: vi.fn((listener: (next: DesktopWindowPreviewState) => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      }),
      stopSharing: vi.fn(async () => {}),
      forgetWindow: vi.fn(async () => {}),
      revokeControl: vi.fn(async () => {}),
    };
    const set = (next: DesktopWindowPreviewState) => {
      current = next;
      for (const listener of listeners) listener(next);
    };
    using _bridge = stubGlobal("desktopBridge", {
      windowPreview: bridge,
    } as unknown as DesktopBridge);
    await using screen = await render(
      <RegistryContext.Provider value={appAtomRegistry}>
        <WindowPreviewControlStatus />
      </RegistryContext.Provider>,
    );

    await expect.element(screen.getByRole("button", { name: "Sharing window" })).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Sharing window" }));
    await userEvent.click(page.getByRole("button", { name: "Stop sharing" }));
    await userEvent.click(page.getByRole("button", { name: "Confirm stop sharing" }));
    expect(bridge.stopSharing).toHaveBeenCalledTimes(1);
    await expect
      .element(page.getByRole("button", { name: "Confirm stop sharing" }))
      .not.toBeInTheDocument();

    await act(() => set({ ...current, controlActive: true }));
    await userEvent.click(screen.getByRole("button", { name: "Remote control active" }));
    await userEvent.click(page.getByRole("button", { name: "Revoke control · keep viewing" }));
    expect(bridge.revokeControl).toHaveBeenCalledTimes(1);

    await act(() => set({ active: false, controlActive: false, title: "" }));
    await expect
      .element(screen.getByRole("button", { name: "Remote control active" }))
      .not.toBeInTheDocument();
  });
});

describe("window preview popover helpers", () => {
  it("formats the lease countdown and hides it when unknown or already expired", () => {
    expect(formatWindowPreviewRemaining(undefined, 0)).toBeNull();
    expect(formatWindowPreviewRemaining(0, 0)).toBeNull();
    expect(formatWindowPreviewRemaining(60_000, 0)).toBe("1:00");
    expect(formatWindowPreviewRemaining(60_001, 0)).toBe("1:01");
    expect(formatWindowPreviewRemaining(59_000, 0)).toBe("0:59");
    expect(formatWindowPreviewRemaining(125_000, 5_000)).toBe("2:00");
    expect(formatWindowPreviewRemaining(1_000, 5_000)).toBe("0:00");
  });

  it("builds the revoke-client request from the viewer session id", () => {
    const environmentId = EnvironmentId.make("env-1");
    expect(windowPreviewDisconnectRequest(environmentId, "session-1")).toEqual({
      environmentId,
      input: { sessionId: "session-1" },
    });
  });

  it("splits the host's viewer and project summary for display", () => {
    expect(splitWindowPreviewViewer("Pixel E2E · hello-world-go")).toEqual({
      viewer: "Pixel E2E",
      project: "hello-world-go",
    });
    expect(splitWindowPreviewViewer("Pixel E2E")).toEqual({
      viewer: "Pixel E2E",
      project: undefined,
    });
    expect(splitWindowPreviewViewer("A · B · C")).toEqual({ viewer: "A · B", project: "C" });
  });
});
