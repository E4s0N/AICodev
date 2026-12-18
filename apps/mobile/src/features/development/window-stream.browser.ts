export function start() {
  const video = document.querySelector("video");
  const code = document.querySelector("input");
  const form = document.querySelector("form");
  const status = document.querySelector("output");
  const leave = document.querySelector<HTMLButtonElement>("button#leave");
  const zoom = document.querySelector<HTMLButtonElement>("button#zoom");
  if (!video || !code || !form || !status || !leave || !zoom) return;
  let current: RTCPeerConnection | undefined;
  let timeout: number | undefined;
  let request: AbortController | undefined;

  const disconnect = (message: string) => {
    clearTimeout(timeout);
    request?.abort();
    current?.close();
    current = undefined;
    video.srcObject = null;
    video.hidden = true;
    video.classList.remove("zoom");
    zoom.hidden = true;
    form.hidden = false;
    status.textContent = message;
  };

  leave.onclick = () => {
    disconnect("已断开");
    // oxlint-disable-next-line unicorn/require-post-message-target-origin -- React Native WebView accepts one string.
    window.ReactNativeWebView.postMessage("close");
  };
  zoom.onclick = () => {
    zoom.textContent = video.classList.toggle("zoom") ? "适应窗口" : "放大";
  };
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && current) disconnect("已暂停，请重新连接");
  });
  window.addEventListener("pagehide", () => disconnect("已断开"));

  form.onsubmit = async (event) => {
    event.preventDefault();
    if (current || !/^\d{8}$/.test(code.value)) return;
    if (typeof RTCPeerConnection === "undefined") {
      status.textContent = "此 WebView 不支持 WebRTC";
      return;
    }
    const pin = code.value;
    code.value = "";
    code.blur();
    form.hidden = true;
    status.textContent = "正在连接桌面…";
    const pc = new RTCPeerConnection({ iceServers: [] });
    current = pc;
    const abort = new AbortController();
    request = abort;
    const began = performance.now();
    timeout = window.setTimeout(() => disconnect("未收到首帧，请检查 ADB 转发和媒体网络"), 20000);
    pc.onconnectionstatechange = () => {
      if (pc === current && ["disconnected", "failed", "closed"].includes(pc.connectionState)) {
        disconnect("媒体连接已断开，请重新申请");
      }
    };
    pc.ontrack = ({ track }) => {
      if (pc !== current) return;
      track.onended = () => {
        if (pc === current) disconnect("共享已结束");
      };
      video.srcObject = new MediaStream([track]);
      video.hidden = false;
      video.requestVideoFrameCallback(() => {
        if (pc !== current) return;
        clearTimeout(timeout);
        zoom.hidden = false;
        zoom.textContent = "放大";
        const elapsed = Math.round(performance.now() - began);
        status.textContent = "首帧 " + elapsed + " ms";
        void pc
          .getStats()
          .then((stats) => {
            if (pc !== current) return;
            let codec = "";
            let path = "";
            stats.forEach((item) => {
              if (item.type === "inbound-rtp") codec = stats.get(item.codecId)?.mimeType ?? "";
              if (item.type === "candidate-pair" && item.nominated) {
                path = stats.get(item.localCandidateId)?.candidateType ?? "";
              }
            });
            status.textContent = [codec, path, "首帧 " + elapsed + " ms"]
              .filter(Boolean)
              .join(" · ");
          })
          .catch(() => undefined);
      });
    };
    try {
      pc.addTransceiver("video", { direction: "recvonly" });
      await pc.setLocalDescription(await pc.createOffer());
      if (pc !== current) return;
      if (pc.iceGatheringState !== "complete") {
        await new Promise<void>((resolve) => {
          pc.onicegatheringstatechange = () => {
            if (pc.iceGatheringState === "complete") resolve();
          };
          abort.signal.addEventListener("abort", () => resolve(), { once: true });
        });
      }
      if (current !== pc || !pc.localDescription) return;
      const response = await fetch("http://127.0.0.1:9471/offer", {
        method: "POST",
        headers: { "Content-Type": "application/sdp", "X-Preview-Code": pin },
        body: pc.localDescription.sdp,
        signal: abort.signal,
        credentials: "omit",
        redirect: "error",
      });
      if (pc !== current) return;
      if (!response.ok) {
        disconnect(
          response.status === 401 ? "连接码错误，请重试" : "邀请已失效，请在电脑上重新发起",
        );
        return;
      }
      status.textContent = "已配对，等待视频首帧…";
      await pc.setRemoteDescription({ type: "answer", sdp: await response.text() });
    } catch {
      if (pc === current) disconnect("无法连接，请检查桌面邀请和 9471 端口转发");
    }
  };
}
