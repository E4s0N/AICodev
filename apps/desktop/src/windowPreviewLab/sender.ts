import { ipcRenderer } from "electron";

export function setupSender(
  button: HTMLButtonElement,
  status: HTMLElement,
  getStream: () => MediaStream | undefined,
) {
  let generation = 0;
  let session: string | undefined;
  let peer: RTCPeerConnection | undefined;
  let timeout: number | undefined;

  function stop(message = "") {
    window.clearTimeout(timeout);
    session = undefined;
    peer?.close();
    peer = undefined;
    ipcRenderer.send("revoke");
    button.textContent = "连接手机";
    status.textContent = message;
  }

  button.onclick = () => {
    if (session) return stop(peer?.connectionState === "connected" ? "手机已断开" : "已取消");
    if (!getStream()) return;
    session = String(++generation);
    status.textContent = "生成连接码…";
    button.textContent = "取消连接";
    ipcRenderer.send("invite", session);
  };
  ipcRenderer.on("code", (_event, id: string, code: string) => {
    if (id === session) status.textContent = "手机连接码 " + code + " · 2 分钟有效";
  });
  ipcRenderer.on("expired", (_event, id: string, message: string) => {
    if (id === session) stop(message);
  });
  ipcRenderer.on("offer", async (_event, id: string, offer: string) => {
    const track = getStream()?.getVideoTracks()[0];
    if (id !== session || !track || peer) return;
    status.textContent = "视频协商中…";
    const pc = new RTCPeerConnection({ iceServers: [] });
    peer = pc;
    timeout = window.setTimeout(() => stop("连接超时，请检查媒体网络"), 20000);
    pc.onconnectionstatechange = () => {
      if (pc !== peer) return;
      if (pc.connectionState === "connected") {
        window.clearTimeout(timeout);
        timeout = window.setTimeout(() => stop("已达到 30 分钟上限"), 1800000);
        button.textContent = "断开手机";
        status.textContent = "手机已连接 · 只读";
      } else if (["failed", "disconnected", "closed"].includes(pc.connectionState)) {
        stop("手机已断开");
      }
    };
    try {
      await pc.setRemoteDescription({ type: "offer", sdp: offer });
      if (peer !== pc) return;
      const transceiver = pc.getTransceivers()[0];
      if (!transceiver || transceiver.receiver.track.kind !== "video")
        throw new Error("Expected video");
      transceiver.direction = "sendonly";
      await transceiver.sender.replaceTrack(track);
      const sendAnswer = () => {
        if (peer !== pc || !pc.localDescription || pc.iceGatheringState !== "complete") return;
        pc.onicegatheringstatechange = null;
        ipcRenderer.send("answer", id, pc.localDescription.sdp);
      };
      await pc.setLocalDescription(await pc.createAnswer());
      if (peer !== pc) return;
      const parameters = transceiver.sender.getParameters();
      for (const encoding of parameters.encodings) encoding.maxBitrate = 1_500_000;
      await transceiver.sender.setParameters(parameters);
      pc.onicegatheringstatechange = sendAnswer;
      sendAnswer();
    } catch {
      if (pc === peer) stop("视频协商失败");
    }
  });
  return stop;
}
