import type { WindowPreviewMessageKey } from "@aicodev/client-runtime/windowPreview/viewer";
import { AuthDesktopPreviewViewScope } from "@aicodev/contracts";
import { AUTH_SCOPE_OPTIONS } from "@aicodev/shared/authScopeOptions";
import { mSource, msg } from "gt-react-native";

import type { MessageResolver } from "../../i18n/messages";

export interface WindowPreviewCopy {
  readonly title: string;
  readonly detail: string;
}

/** English copy for every viewer state. Resolution and translation happen at the call site. */
const COPY: Record<WindowPreviewMessageKey, WindowPreviewCopy> = {
  permission_required: {
    title: msg("Window preview needs permission"),
    detail: msg(
      "This connection doesn't include the View desktop windows permission. Pair this device again with a new link that enables View desktop windows, then try again.",
    ),
  },
  host_unavailable: {
    title: msg("Computer unavailable"),
    detail: msg(
      "The desktop app isn't connected or has no window preview ready. Make sure aicodev is open on your computer, then try again.",
    ),
  },
  protocol_unsupported: {
    title: msg("Update aicodev on your computer"),
    detail: msg(
      "The desktop app doesn't support this window preview version. Update aicodev on your computer, then try again.",
    ),
  },
  protocol_error: {
    title: msg("Preview connection error"),
    detail: msg("The desktop app sent an invalid preview message. Try again."),
  },
  busy: {
    title: msg("Another device is viewing"),
    detail: msg(
      "Another device is already viewing a window on this computer. Wait for it to finish, then try again.",
    ),
  },
  already_active: {
    title: msg("Preview already active"),
    detail: msg("A window preview for this device is already running. Apply again to replace it."),
  },
  target_unavailable: {
    title: msg("Conversation unavailable"),
    detail: msg(
      "This project or thread isn't available for window preview. Go back and try again.",
    ),
  },
  request_failed: {
    title: msg("Couldn't start the preview"),
    detail: msg("The window preview request wasn't accepted. Try again."),
  },
  session_unavailable: {
    title: msg("Preview no longer available"),
    detail: msg("This preview session ended or was replaced. Apply again to start a new one."),
  },
  negotiation_failed: {
    title: msg("Couldn't start video"),
    detail: msg("The video connection could not be negotiated. Try again."),
  },
  connection_unavailable: {
    title: msg("Not connected"),
    detail: msg("This device isn't connected to the computer. Reconnect, then try again."),
  },
  connection_dropped: {
    title: msg("Connection dropped"),
    detail: msg("The connection dropped before the preview finished. Try again."),
  },
  media_unsupported: {
    title: msg("Video isn't supported here"),
    detail: msg(
      "This device's viewer can't play the desktop video stream. Update aicodev on this device, then try again.",
    ),
  },
  media_failed: {
    title: msg("Video unavailable"),
    detail: msg("The desktop video stream could not be played. Try again."),
  },
  internal_error: {
    title: msg("Something went wrong"),
    detail: msg("The window preview couldn't be completed. Try again."),
  },
  host_denied: {
    title: msg("Request denied"),
    detail: msg("The request was denied on your computer. Apply again to ask for another window."),
  },
  host_stopped: {
    title: msg("Sharing ended"),
    detail: msg("Sharing was stopped on your computer. Apply again to view a window."),
  },
  viewer_stopped: {
    title: msg("Preview stopped"),
    detail: msg("The preview stopped when you left. Start again to continue viewing."),
  },
  viewer_disconnected: {
    title: msg("Connection lost"),
    detail: msg("This device disconnected from the computer. Reconnect, then apply again."),
  },
  approval_timeout: {
    title: msg("Approval timed out"),
    detail: msg("No one approved the request on your computer in time. Apply again to ask again."),
  },
  view_timeout: {
    title: msg("Session timed out"),
    detail: msg("Window preview sessions last up to 30 minutes. Apply again to continue viewing."),
  },
  window_hidden: {
    title: msg("Window hidden"),
    detail: msg("The shared window is hidden or minimized. Restore it on your computer to resume."),
  },
  window_closed: {
    title: msg("Window closed"),
    detail: msg("The shared window closed, so sharing ended. Apply again to view a window."),
  },
  target_changed: {
    title: msg("Window changed"),
    detail: msg("The shared window is no longer the one selected. Apply again to view a window."),
  },
  session_locked: {
    title: msg("Computer locked"),
    detail: msg("The computer is locked. Unlock it to resume the preview."),
  },
  recompiling: {
    title: msg("App restarting"),
    detail: msg("The app is recompiling or restarting. The preview resumes when it is ready."),
  },
  paused_by_host: {
    title: msg("Preview paused"),
    detail: msg("Sharing paused on your computer. It resumes when sharing continues."),
  },
  no_preview_surface: {
    title: msg("No preview available"),
    detail: msg(
      "This project has no running app window or web preview. Open the app or start its dev server, then try again.",
    ),
  },
  control_unavailable: {
    title: msg("Remote control unavailable"),
    detail: msg("The computer can't accept control for this window right now."),
  },
  control_denied: {
    title: msg("Control request denied"),
    detail: msg("The control request was denied on your computer."),
  },
  control_timeout: {
    title: msg("Control request timed out"),
    detail: msg("No one approved control on your computer in time. Request control again."),
  },
  control_expired: {
    title: msg("Control ended"),
    detail: msg("The control lease ended. Request control again to continue."),
  },
  control_failed: {
    title: msg("Control input wasn't delivered"),
    detail: msg("The computer couldn't deliver that input. Request control again."),
  },
};

export const windowPreviewLabels = {
  fallbackTitle: msg("Window preview"),
  rotatePreview: msg("Rotate preview"),
  hideToolbar: msg("Hide toolbar"),
  showToolbar: msg("Show toolbar"),
  readOnly: msg("Read-only"),
  backToChat: msg("Back to chat"),
  cancelRequest: msg("Cancel request"),
  endPreview: msg("End preview"),
  tryAgain: msg("Try again"),
  applyAgain: msg("Apply again"),
  startAgain: msg("Start again"),
  waitingTitle: msg("Waiting for approval"),
  waitingDetail: msg(
    "Approve this window on your computer to start viewing. The computer will ask which window to share.",
  ),
  startingTitle: msg("Starting preview…"),
  connectingTitle: msg("Connecting video…"),
  connectingDetail: msg("Waiting for the first frame from your computer."),
  live: msg("Live"),
  waitingForFrame: msg("Waiting for first frame"),
  checkingTitle: msg("Checking window preview…"),
  desktopWindow: msg("Desktop window"),
  exitPreview: msg("Exit window preview"),
  permissionTitle: msg("Window preview needs permission"),
  permissionFallbackLabel: msg("View desktop windows"),
  permissionHint: msg(
    "You can check the permissions a connection has under Your permissions in the environment's settings.",
  ),
  permissionTryAgain: msg("I've paired again"),
  readOnlyHint: msg("Read-only view. Controls aren't available."),
  requestControl: msg("Start control"),
  requestingControl: msg("Connecting…"),
  releaseControl: msg("Release control"),
  controlActive: msg("Controlling"),
  controlHint: msg(
    "Tap: click. Move: hover. Hold: right-click. Double-tap: double-click. Turn on Drag to drag. Two fingers scroll. Keep this screen open while controlling.",
  ),
  virtualMouse: msg("Virtual mouse"),
  virtualMouseOn: msg("Virtual mouse on"),
  mouseLeft: msg("Left button"),
  mouseRight: msg("Right button"),
  mouseWheel: msg("Scroll wheel"),
  mouseHint: msg(
    "Slide to move. Tap to click. Hold briefly, then slide to drag. Hold still to right-click. Use the buttons and wheel at the pointer.",
  ),
  dragMode: msg("Drag"),
  dragModeActive: msg("Drag on"),
  modifierShift: msg("Shift"),
  modifierShiftOn: msg("Shift on"),
  modifierControl: msg("Ctrl"),
  modifierControlOn: msg("Ctrl on"),
  keyboardMode: msg("Keyboard"),
  closeKeyboard: msg("Close keyboard"),
  sendText: msg("Send text"),
  enterKey: msg("Enter"),
  backspaceKey: msg("Backspace"),
  tabKey: msg("Tab"),
  quickKeysLabel: msg("Quick keys"),
  escapeKey: msg({ context: "keyboard key" })`Esc`,
  deleteKey: msg({ context: "keyboard key" })`Del`,
  arrowLeftKey: msg({ context: "keyboard key" })`Left`,
  arrowUpKey: msg({ context: "keyboard key" })`Up`,
  arrowDownKey: msg({ context: "keyboard key" })`Down`,
  arrowRightKey: msg({ context: "keyboard key" })`Right`,
  homeKey: msg({ context: "keyboard key" })`Home`,
  endKey: msg({ context: "keyboard key" })`End`,
  pageUpKey: msg({ context: "keyboard key" })`PgUp`,
  pageDownKey: msg({ context: "keyboard key" })`PgDn`,
  controlTextPlaceholder: msg("Type text to send"),
  controlTextHint: msg(
    "Uses your device keyboard and input method. Tap Send text to submit; Enter, Backspace and Tab use the buttons.",
  ),
  controlLayerLabel: msg("Remote window controls"),
  fitWindow: msg("Fit to window"),
  actualSize: msg("Actual size"),
  zoomControlsLabel: msg("Window preview zoom"),
  localViewLayerLabel: msg("Window preview zoom and pan"),
};

/** Resolves one viewer state's title and detail in the active locale. */
export function windowPreviewCopy(
  key: WindowPreviewMessageKey,
  resolve: MessageResolver = mSource,
): WindowPreviewCopy {
  const entry = COPY[key];
  return { title: resolve(entry.title), detail: resolve(entry.detail) };
}

/** The permission entry for viewing desktop windows, once the server declares it. */
export function windowPreviewPermissionOption() {
  return AUTH_SCOPE_OPTIONS.find((option) => option.scope === AuthDesktopPreviewViewScope);
}

export function windowPreviewPermissionLabel(resolve: MessageResolver = mSource): string {
  const option = windowPreviewPermissionOption();
  return option === undefined
    ? resolve(windowPreviewLabels.permissionFallbackLabel)
    : resolve(option.title);
}

export function windowPreviewPermissionDescription(
  resolve: MessageResolver = mSource,
): string | null {
  const option = windowPreviewPermissionOption();
  return option === undefined ? null : resolve(option.description);
}

export function formatWindowPreviewTime(atMs: number, locale?: string): string {
  return new Date(atMs).toLocaleTimeString(locale, {
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
  });
}

export function formatWindowPreviewGeometry(geometry: {
  readonly widthPx: number;
  readonly heightPx: number;
}): string {
  return `${geometry.widthPx} × ${geometry.heightPx}`;
}
