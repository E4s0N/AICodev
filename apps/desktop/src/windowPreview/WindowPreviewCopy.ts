import { msg } from "gt-i18n";

import { m } from "../i18n/messages.ts";
import type { WindowPreviewPageStrings } from "./WindowPreviewIpc.ts";

/** Copy for the desktop-owned approval and capture window, resolved in the active UI language. */
export const windowPreviewPageStrings = (): WindowPreviewPageStrings => ({
  brand: "AICodev",
  requestEyebrow: m(msg("Window preview request")),
  requestHeading: m(msg("Share a window with a paired device?")),
  requestDescription: m(
    msg("Devices with control permission can also click and type in supported windows."),
  ),
  projectLabel: m(msg("Project")),
  threadLabel: m(msg("Thread")),
  requesterLabel: m(msg("Requested by")),
  windowsHeading: m(msg("Choose a window")),
  refresh: m(msg("Refresh")),
  loadingWindows: m(msg("Looking for windows…")),
  noWindows: m(msg("No shareable windows. Open the window you want to share, then refresh.")),
  allow: m(msg("Share window")),
  deny: m(msg("Deny")),
  startingCapture: m(msg("Starting capture…")),
  captureFailed: m(
    msg(
      "Could not capture that window. It may have closed or become unavailable. Choose another window.",
    ),
  ),
  controlBadge: m(msg("Remote control")),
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
