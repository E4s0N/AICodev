import type { DesktopBridge } from "@aicodev/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { act, render, stubGlobal } from "../../../test/render";
import { WindowPreviewRecordingButton } from "./WindowPreviewRecordingButton";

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

it("flashes while controlling, shows the recording prompt and sharing actions, then grays out", async () => {
  const preview = makeBridge({ active: true, controlActive: true, title: "Sharing Desktop" });
  using _bridge = stubGlobal("desktopBridge", {
    windowPreview: preview.bridge,
  } as unknown as DesktopBridge);
  await using screen = await render(<WindowPreviewRecordingButton />);
  const button = screen.getByRole("button", { name: "Record remote control" });

  await expect.element(button).toBeEnabled();
  await vi.waitFor(() =>
    expect(button.element().querySelector('[class*="animate-pulse"]')).not.toBeNull(),
  );

  await userEvent.click(button);
  await expect.element(page.getByText("Recording", { exact: true })).toBeVisible();
  await expect.element(page.getByText(/Recording is not available yet/)).toBeVisible();
  await expect.element(page.getByText("Sharing Desktop")).toBeVisible();
  await userEvent.click(page.getByRole("button", { name: "Stop sharing" }));
  expect(preview.bridge.stopSharing).toHaveBeenCalledTimes(1);

  await act(() => preview.set({ active: true, controlActive: false, title: "Sharing Desktop" }));
  await expect.element(button).toBeEnabled();
  expect(button.element().querySelector('[class*="animate-pulse"]')).toBeNull();
  await userEvent.click(button);
  await expect.element(page.getByText(/Remote control has ended/)).toBeVisible();
  await userEvent.click(page.getByRole("button", { name: "Forget window" }));
  expect(preview.bridge.forgetWindow).toHaveBeenCalledTimes(1);

  await act(() => preview.set({ active: false, controlActive: false, title: "" }));
  await expect.element(button).toBeDisabled();
});
