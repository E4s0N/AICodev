import { msg } from "gt-i18n";

import { m } from "../i18n/messages.ts";
import type { WindowPreviewPageStrings } from "./WindowPreviewIpc.ts";

/** Copy for the desktop-owned approval and capture window, resolved in the active UI language. */
export const windowPreviewPageStrings = (): WindowPreviewPageStrings => ({
  brand: "T3 Code",
  requestEyebrow: m(msg("Window preview request")),
  requestHeading: m(msg("A paired device wants to view a window on this computer.")),
  requestDescription: m(
    msg(
      "Choose one window to share. Only that window is captured, and only while you keep sharing.",
    ),
  ),
  projectLabel: m(msg("Project")),
  threadLabel: m(msg("Thread")),
  requesterLabel: m(msg("Requested by")),
  windowsHeading: m(msg("Choose a window")),
  refresh: m(msg("Refresh")),
  loadingWindows: m(msg("Looking for windows…")),
  noWindows: m(msg("No shareable windows. Open the window you want to share, then refresh.")),
  allow: m(msg("Allow read-only view")),
  deny: m(msg("Deny")),
  startingCapture: m(msg("Starting capture…")),
  captureFailed: m(
    msg(
      "Could not capture that window. It may have closed or become unavailable. Choose another window.",
    ),
  ),
  readOnlyBadge: m(msg("Read-only")),
  sharingHeading: m(msg("Sharing this window")),
  sharingDescription: m(msg("Only this window is captured. Stop sharing at any time.")),
  waitingViewer: m(msg("Waiting for the viewer to connect…")),
  connected: m(msg("Connected")),
  paused: m(msg("Paused")),
  connectionFailed: m(msg("The viewer connection was lost. Sharing has stopped.")),
  windowEnded: m(msg("This window is no longer available. Sharing has stopped.")),
  stopSharing: m(msg("Stop sharing")),
  forgetWindow: m(msg("Forget window")),
  thumbnailImageAlt: m(msg("Window preview")),
  viewerFallback: m(msg("Paired device")),
  unknownProject: m(msg("Unknown project")),
});

export const windowPreviewRequestTitle = () => m(msg("Window preview request"));
export const windowPreviewSharingTitle = (label: string) => m(msg`Sharing ${{ label }}`);

export const windowPreviewControlPrompt = (viewerLabel: string) => ({
  title: m(msg("Allow remote control?")),
  message: m(msg`Allow ${{ device: viewerLabel }} to control this window?`),
  detail: m(
    msg(
      "The paired device can click, scroll, drag and type in this window for up to 5 minutes. Control stops after 5 minutes, if you stop sharing, or if this window loses focus or another window opens.",
    ),
  ),
  allowLabel: m(msg("Allow control")),
  denyLabel: m(msg("Deny")),
});
