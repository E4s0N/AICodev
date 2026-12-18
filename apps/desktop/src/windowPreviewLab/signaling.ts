// oxlint-disable-next-line effecttsgo/node-builtin-import -- This standalone Electron experiment owns a one-shot loopback listener.
import * as NodeHttp from "node:http";
import type { WebContents } from "electron";

const port = 9471;
const host = "127.0.0.1";
const address = host + ":" + port;
const limit = 65536;

export function installSignaling(contents: WebContents, capturing: () => boolean) {
  let close: (() => void) | undefined;
  contents.ipc.on("invite", (event, id: string) => {
    if (event.senderFrame !== contents.mainFrame || !capturing() || close) return;
    const code = String(crypto.getRandomValues(new Uint32Array(1))[0]! % 100000000).padStart(
      8,
      "0",
    );
    let attempts = 0;
    let consumed = false;
    let pending: NodeHttp.ServerResponse | undefined;
    const server = NodeHttp.createServer(
      { requestTimeout: 10000, headersTimeout: 5000 },
      (req, res) => {
        res.setHeader("Cache-Control", "no-store");
        if (
          req.method !== "POST" ||
          req.url !== "/offer" ||
          req.headers.host !== address ||
          req.headers.origin !== "http://" + address ||
          req.headers["content-type"] !== "application/sdp" ||
          !capturing() ||
          consumed ||
          close !== stop
        ) {
          res.writeHead(403).end();
          return;
        }
        if (req.headers["x-preview-code"] !== code) {
          res.writeHead(401).end();
          if (++attempts >= 5) fail("验证码错误次数过多");
          return;
        }
        consumed = true;
        pending = res;
        const length = Number(req.headers["content-length"]);
        if (!Number.isSafeInteger(length) || length < 1 || length > limit) {
          fail("无效的协商请求");
          return;
        }
        let offer = "";
        req.setEncoding("utf8");
        req.on("data", (chunk: string) => {
          offer += chunk;
        });
        req.on("end", () => {
          if (close !== stop || pending !== res) return;
          if (
            !offer.startsWith("v=0") ||
            offer.match(/^m=/gm)?.length !== 1 ||
            !/^m=video /m.test(offer) ||
            !/^a=recvonly\r?$/m.test(offer)
          ) {
            fail("只接受单路视频");
            return;
          }
          contents.send("offer", id, offer);
        });
        res.on("close", () => {
          if (pending === res && close === stop) fail("手机已断开");
        });
      },
    );
    function stop() {
      if (close !== stop) return;
      close = undefined;
      clearTimeout(timeout);
      contents.ipc.removeListener("answer", answer);
      pending?.writeHead(410).end();
      pending = undefined;
      server.close();
      server.closeAllConnections();
    }
    function fail(message: string) {
      if (close !== stop) return;
      stop();
      if (!contents.isDestroyed()) contents.send("expired", id, message);
    }
    function answer(event: Electron.IpcMainEvent, session: string, sdp: string) {
      if (session !== id || !pending || event.senderFrame !== contents.mainFrame) return;
      const response = pending;
      pending = undefined;
      response.writeHead(200, { "Content-Type": "application/sdp", Connection: "close" });
      response.end(sdp, stop);
    }
    close = stop;
    // oxlint-disable-next-line effecttsgo/global-timers -- Expire the Electron listener even when the renderer is suspended.
    const timeout = setTimeout(() => fail("连接码已过期"), 120000);
    contents.ipc.on("answer", answer);
    server.maxConnections = 4;
    server.on("error", () => fail("无法监听本机 9471 端口"));
    server.listen(port, host, () => {
      if (close === stop) contents.send("code", id, code);
      else server.close();
    });
  });
  contents.ipc.on("revoke", () => close?.());
  contents.once("destroyed", () => close?.());
}
