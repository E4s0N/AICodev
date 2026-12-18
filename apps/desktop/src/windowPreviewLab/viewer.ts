import { ipcRenderer } from "electron";
import { setupSender } from "./sender.ts";

window.addEventListener("DOMContentLoaded", () => {
  const action = document.querySelector<HTMLButtonElement>("#action");
  const share = document.querySelector<HTMLButtonElement>("#share");
  const connection = document.getElementById("connection");
  if (!share || !connection) return;
  const hint = document.querySelector("p");
  const list = document.getElementById("windows");
  const video = document.querySelector("video");
  const state = document.getElementById("state");
  const size = document.querySelector("output");
  if (!action || !hint || !list || !video || !state || !size) return;

  let stream: MediaStream | undefined;
  const stopSharing = setupSender(share, connection, () => stream);
  let selecting = false;
  let title = "";
  let timer: number | undefined;
  let firstFrameTimer: number | undefined;

  const reset = (message: string) => {
    stopSharing();
    share.hidden = true;
    window.clearTimeout(timer);
    window.clearTimeout(firstFrameTimer);
    ipcRenderer.send("stopped");
    stream?.getTracks().forEach((track) => track.stop());
    stream = undefined;
    video.srcObject = null;
    video.hidden = true;
    hint.hidden = false;
    list.replaceChildren();
    list.hidden = true;
    state.textContent = message;
    size.textContent = "";
    title = "";
    action.disabled = false;
    action.textContent = "选择窗口";
  };

  ipcRenderer.on("windows", (_event, names: string[]) => {
    if (!selecting) return;
    hint.hidden = true;
    list.hidden = false;
    names.forEach((name, index) => {
      const item = document.createElement("button");
      item.textContent = name;
      item.onclick = () => {
        title = name;
        state.textContent = "等待首帧";
        list.hidden = true;
        list.replaceChildren();
        ipcRenderer.send("choose", index);
      };
      list.append(item);
    });
    list.querySelector("button")?.focus();
  });

  // Minimized Windows sources can keep a live track with a frozen last frame.
  const checkVisibility = (current: MediaStream) => {
    timer = window.setTimeout(async () => {
      const visible = await ipcRenderer.invoke("visible").catch(() => false);
      if (current !== stream) return;
      if (!visible) return reset("窗口不可见，请恢复后重新选择");
      checkVisibility(current);
    }, 1000);
  };

  const start = async () => {
    selecting = true;
    state.textContent = "选择要预览的窗口";
    action.textContent = "取消";
    try {
      const next = await navigator.mediaDevices.getDisplayMedia({
        video: { width: { max: 1280 }, frameRate: { max: 15 } },
        audio: false,
      });
      if (!selecting) {
        next.getTracks().forEach((track) => track.stop());
        reset("已取消");
        return;
      }
      stream = next;
      const track = next.getVideoTracks()[0];
      if (!track) return reset("没有可用的视频轨道");
      track.onended = () => {
        if (stream === next) reset("窗口已关闭");
      };
      track.onmute = () => {
        if (stream === next) reset("采集已暂停，请重新选择窗口");
      };
      firstFrameTimer = window.setTimeout(() => {
        if (stream === next) reset("未收到首帧，请恢复目标窗口后重试");
      }, 10000);
      video.onplaying = () => {
        if (stream !== next) return;
        window.clearTimeout(firstFrameTimer);
        state.textContent = title;
        share.hidden = false;
      };
      video.srcObject = next;
      video.hidden = false;
      checkVisibility(next);
      action.textContent = "停止预览";
    } catch {
      reset(selecting ? "无法采集，请确认窗口仍然可见并重试" : "已取消");
    } finally {
      selecting = false;
    }
  };

  const stop = () => {
    if (selecting) {
      selecting = false;
      action.disabled = true;
      ipcRenderer.send("choose", -1);
    }
    if (stream) reset("已停止");
  };

  video.onresize = () => {
    if (stream) size.textContent = video.videoWidth + " × " + video.videoHeight;
  };
  action.disabled = false;
  action.onclick = () => {
    if (stream || selecting) stop();
    else void start();
  };
  window.addEventListener("keydown", (event) => {
    if (event.key === "Escape") stop();
  });
  window.addEventListener("pagehide", stop);
});
