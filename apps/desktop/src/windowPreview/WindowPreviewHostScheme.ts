/**
 * Dedicated privileged scheme for the approval/capture page. A data: URL is not a secure context
 * in Electron, which hides navigator.mediaDevices.getDisplayMedia from the page.
 */
export const WINDOW_PREVIEW_SCHEME = "aicodev-window-preview";
export const WINDOW_PREVIEW_PAGE_URL = `${WINDOW_PREVIEW_SCHEME}://preview/`;
