import type { DesktopWindowPreviewState } from "@aicodev/contracts";

const inactiveState: DesktopWindowPreviewState = {
  active: false,
  controlActive: false,
  title: "",
};

interface ActiveSession {
  readonly id: symbol;
  readonly revoke?: () => void;
  readonly stop: () => void;
  readonly forget: () => void;
  state: DesktopWindowPreviewState;
}

let activeSession: ActiveSession | null = null;

export const getWindowPreviewDesktopState = (): DesktopWindowPreviewState =>
  activeSession?.state ?? inactiveState;

export const activateWindowPreviewDesktopSession = (
  id: symbol,
  actions: { readonly revoke?: () => void; readonly stop: () => void; readonly forget: () => void },
): void => {
  activeSession = { id, ...actions, state: inactiveState };
};

export const updateWindowPreviewDesktopState = (
  id: symbol,
  state: DesktopWindowPreviewState,
): boolean => {
  if (activeSession?.id !== id) return false;
  activeSession.state = state;
  return true;
};

export const releaseWindowPreviewDesktopSession = (id: symbol): boolean => {
  if (activeSession?.id !== id) return false;
  activeSession = null;
  return true;
};

export const requestStopWindowPreview = (): void => {
  activeSession?.stop();
};

export const requestForgetWindowPreview = (): void => {
  activeSession?.forget();
};

export const requestRevokeWindowPreview = () => activeSession?.revoke?.();
