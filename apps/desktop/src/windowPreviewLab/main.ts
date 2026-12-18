import { app, BrowserWindow, desktopCapturer, session } from "electron";
import type { DesktopCapturerSource, Streams } from "electron";
import { installSignaling } from "./signaling.ts";

// Hidden mDNS candidates do not resolve across the Android emulator's NAT.
app.commandLine.appendSwitch("disable-features", "WebRtcHideLocalIpsWithMdns");

const listWindows = async (lab: BrowserWindow) => {
  const ownId = lab.getMediaSourceId();
  const sources = await desktopCapturer.getSources({
    types: ["window"],
    thumbnailSize: { width: 0, height: 0 },
  });
  return sources.filter(
    (source) => source.id.startsWith("window:") && source.id !== ownId && source.name.trim(),
  );
};

function openLab() {
  const isolated = session.fromPartition("window-preview-lab");
  const lab = new BrowserWindow({
    width: 900,
    height: 640,
    minWidth: 460,
    minHeight: 340,
    backgroundColor: "#101217",
    webPreferences: {
      session: isolated,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      preload: __dirname + "/viewer.cjs",
    },
  });
  lab.removeMenu();
  const contents = lab.webContents;
  contents.setWindowOpenHandler(() => ({ action: "deny" }));
  contents.on("will-navigate", (event) => event.preventDefault());
  // Electron 44 requests "media" with no camera or microphone types before display capture.
  isolated.setPermissionRequestHandler((sender, permission, respond, details) => {
    respond(
      sender === contents &&
        details.isMainFrame &&
        permission === "media" &&
        "mediaTypes" in details &&
        details.mediaTypes.length === 0,
    );
  });
  isolated.setPermissionCheckHandler(() => false);

  let pending: ((streams: Streams | null) => void) | undefined;
  let candidates: DesktopCapturerSource[] = [];
  let activeId: string | undefined;
  installSignaling(contents, () => activeId !== undefined);
  contents.ipc.handle("visible", async () => {
    const id = activeId;
    if (!id) return false;
    return (await listWindows(lab)).some((source) => source.id === id);
  });
  contents.ipc.on("stopped", () => {
    activeId = undefined;
  });
  function finish(streams: Streams | null = null) {
    const respond = pending;
    pending = undefined;
    candidates = [];
    respond?.(streams);
  }

  isolated.setDisplayMediaRequestHandler((request, respond) => {
    if (
      pending ||
      activeId ||
      request.frame !== contents.mainFrame ||
      !request.userGesture ||
      !request.videoRequested ||
      request.audioRequested
    ) {
      respond(null);
      return;
    }
    pending = respond;
    void listWindows(lab)
      .then((sources) => {
        if (pending !== respond) return;
        if (!sources.length) return finish();
        candidates = sources;
        contents.send(
          "windows",
          sources.map((source) => source.name),
        );
      })
      .catch(() => {
        if (pending === respond) finish();
      });
  });

  contents.ipc.on("choose", (event, index: unknown) => {
    if (event.senderFrame !== contents.mainFrame || !pending) return;
    const chosen =
      typeof index === "number" && Number.isInteger(index) ? candidates[index] : undefined;
    if (!chosen) return finish();
    const respond = pending;
    candidates = [];
    void listWindows(lab)
      .then((sources) => {
        if (pending !== respond) return;
        const video = sources.find(
          (source) => source.id === chosen.id && source.name === chosen.name,
        );
        activeId = video?.id;
        finish(video ? { video } : null);
      })
      .catch(() => {
        if (pending === respond) finish();
      });
  });
  lab.on("close", () => finish());
  contents.on("render-process-gone", () => lab.destroy());
  void lab.loadFile(__dirname + "/../../src/windowPreviewLab/index.html");
}

app.on("window-all-closed", () => app.quit());
void app.whenReady().then(openLab);
