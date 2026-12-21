import script from "@aicodev/mobile-window-stream";
import { registerDevMenuItems } from "expo-dev-client";
import { useEffect, useState } from "react";
import { AppState, Modal } from "react-native";
import { WebView } from "react-native-webview";

const source = {
  baseUrl: "http://127.0.0.1:9471/",
  html: `<!doctype html>
<html lang="zh-CN">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; base-uri 'none'; connect-src http://127.0.0.1:9471; media-src blob:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; form-action 'none'">
<style>
*{box-sizing:border-box}body{margin:0;color:#eef1f8;background:#101217;font:15px system-ui;height:100dvh;display:grid;grid-template-rows:auto minmax(0,1fr) auto}
header,footer{display:flex;align-items:center;justify-content:space-between;padding:12px 18px;background:#191d26;gap:8px}
main{overflow:auto;display:grid;align-items:center}form{padding:24px;max-width:420px;margin:auto}p,output{color:#b8c4db;line-height:1.6}
button,input{border:0;border-radius:10px;padding:12px 16px;font:inherit;color:#eef1f8;background:#303849;white-space:nowrap}
input,form button{width:100%;margin-top:12px}input{font-size:20px;letter-spacing:3px;text-align:center}
form button{background:#c3d4ff;color:#142346;font-weight:600}video{width:100%;max-height:100%;object-fit:contain}video.zoom{width:200%;max-height:none}
</style>
<header><strong>窗口预览 · Lab</strong><button id="leave">退出</button></header>
<main>
<form><strong>连接电脑上的窗口</strong><p>在电脑预览窗口中点击“连接手机”，输入 8 位连接码。</p>
<input aria-label="连接码" placeholder="连接码" inputmode="numeric" pattern="[0-9]{8}" maxlength="8" required autocomplete="off">
<button>开始观看</button></form>
<video muted autoplay playsinline hidden></video>
</main>
<footer><output role="status">仅限本机 ADB 转发 · 无音频</output><button id="zoom" hidden>放大</button></footer>
<script>${script}</script><script>AICodevWindowStream.start()</script></html>`,
};

export function WindowPreviewLab() {
  const [open, setOpen] = useState(false);
  // oxlint-disable-next-line aicodev/no-unreasoned-state-sync -- register the native Expo menu and close media when Android backgrounds the app
  useEffect(() => {
    void registerDevMenuItems([
      { name: "Window Preview Lab", shouldCollapse: true, callback: () => setOpen(true) },
    ]);
    const subscription = AppState.addEventListener("change", (state) => {
      if (state !== "active") setOpen(false);
    });
    return () => {
      subscription.remove();
      void registerDevMenuItems([]);
    };
  }, []);
  if (!open) return null;
  return (
    <Modal
      visible
      onRequestClose={() => setOpen(false)}
      supportedOrientations={["portrait", "landscape"]}
    >
      <WebView
        source={source}
        originWhitelist={["*"]}
        onShouldStartLoadWithRequest={({ url }) => url === source.baseUrl || url === "about:blank"}
        mediaPlaybackRequiresUserAction={false}
        allowFileAccess={false}
        onMessage={({ nativeEvent }) => {
          if (nativeEvent.data === "close") setOpen(false);
        }}
        onRenderProcessGone={() => setOpen(false)}
      />
    </Modal>
  );
}
