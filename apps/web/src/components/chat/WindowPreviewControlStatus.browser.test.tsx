import type { DesktopBridge } from "@aicodev/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { act, render, stubGlobal } from "../../../test/render";
import { WindowPreviewControlStatus } from "./WindowPreviewControlStatus";

interface PreviewState {
  readonly active: boolean;
  readonly controlActive: boolean;
  readonly title: string;
}

function makeBridge(initial: PreviewState) {
  let state = initial;
  const listeners = new Set<(next: PreviewState) => void>();
  return {
    bridge: {
      getState: vi.fn(async () => state),
      onStateChange: vi.fn((listener: (next: PreviewState) => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      }),
      stopSharing: vi.fn(async () => {}),
      forgetWindow: vi.fn(async () => {}),
    },
    set(next: PreviewState) {
      state = next;
      for (const listener of listeners) listener(next);
    },
  };
}

it("appears only while controlling, shows the control actions, and disappears when control ends", async () => {
  const preview = makeBridge({ active: true, controlActive: false, title: "Sharing Desktop" });
  using _bridge = stubGlobal("desktopBridge", {
    windowPreview: preview.bridge,
  } as unknown as DesktopBridge);
  await using screen = await render(<WindowPreviewControlStatus />);
  const controlButton = () => screen.getByRole("button", { name: "Remote control active" });

  await expect.element(controlButton()).not.toBeInTheDocument();

  await act(() => preview.set({ active: true, controlActive: true, title: "Sharing Desktop" }));
  const button = controlButton();
  await expect.element(button).toBeVisible();
  await vi.waitFor(() =>
    expect(button.element().querySelector('[class*="animate-ping"]')).not.toBeNull(),
  );

  await userEvent.click(button);
  await expect
    .element(page.getByText("Another device is controlling a window on this computer."))
    .toBeVisible();
  await expect.element(page.getByText("Sharing Desktop")).toBeVisible();
  await userEvent.click(page.getByRole("button", { name: "Stop sharing" }));
  expect(preview.bridge.stopSharing).toHaveBeenCalledTimes(1);

  await act(() => preview.set({ active: true, controlActive: false, title: "Sharing Desktop" }));
  await expect.element(controlButton()).not.toBeInTheDocument();

  await act(() => preview.set({ active: true, controlActive: true, title: "Sharing Desktop" }));
  await userEvent.click(controlButton());
  await userEvent.click(page.getByRole("button", { name: "Forget window" }));
  expect(preview.bridge.forgetWindow).toHaveBeenCalledTimes(1);

  await act(() => preview.set({ active: false, controlActive: false, title: "" }));
  await expect.element(controlButton()).not.toBeInTheDocument();
});
