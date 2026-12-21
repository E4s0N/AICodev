import * as NodeVM from "node:vm";
import { describe, expect, it, vi } from "vite-plus/test";

import {
  isWindowPreviewStreamErrorCode,
  isWindowPreviewStreamEpoch,
  isWindowPreviewStreamIceCandidate,
  isWindowPreviewStreamRejectReason,
  isWindowPreviewStreamSdp,
  WINDOW_PREVIEW_STREAM_ERROR_CODES,
  WINDOW_PREVIEW_STREAM_MAX_DETAIL_BYTES,
  WINDOW_PREVIEW_STREAM_MAX_ICE_BYTES,
  WINDOW_PREVIEW_STREAM_MAX_REASON_BYTES,
  WINDOW_PREVIEW_STREAM_MAX_SDP_BYTES,
  windowPreviewStreamDocument,
  windowPreviewStreamInjection,
  windowPreviewStreamMessage,
  type WindowPreviewStreamConfiguration,
} from "./window-preview-stream-document";

const CSP =
  "default-src 'none'; media-src blob:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'";

const extractInlineScript = (html: string): string => {
  const match = html.match(/<script>([\s\S]*)<\/script>/);
  if (!match?.[1]) throw new Error("missing inline script");
  return match[1];
};

const runDocument = (
  configuration: WindowPreviewStreamConfiguration,
  script: string,
  options: { readonly withStart?: boolean } = {},
) => {
  const html = windowPreviewStreamDocument(configuration, script);
  const messages: Array<Record<string, unknown>> = [];
  const listeners = new Map<string, () => void>();
  const sandboxWindow = {
    ReactNativeWebView: {
      postMessage: vi.fn((data: string) => {
        messages.push(JSON.parse(data) as Record<string, unknown>);
      }),
    },
    addEventListener: vi.fn((type: string, listener: () => void) => {
      listeners.set(type, listener);
    }),
  } as Record<string, unknown> & {
    ReactNativeWebView: { postMessage: (data: string) => void };
    addEventListener: (type: string, listener: () => void) => void;
  };
  if (options.withStart !== false) {
    sandboxWindow["AICodevWindowPreviewStream"] = {
      start: (received: unknown) => {
        sandboxWindow["__configuration"] = received;
      },
      stop: () => {
        sandboxWindow["__stopped"] = true;
      },
    };
  }
  NodeVM.runInNewContext(extractInlineScript(html), { window: sandboxWindow });
  return { html, messages, listeners, sandboxWindow };
};

describe("window preview stream document", () => {
  it("embeds the CSP, epoch config, and escaped script in one inline script", () => {
    const hostileScript = [
      'var probe = "</script><script>alert(1)</script>";',
      "window.__probe = probe;",
      'var upper = "</SCRIPT>";',
      "window.__upper = upper;",
      "window.AICodevWindowPreviewStream = {",
      "  start: function (configuration) { window.__configuration = configuration; },",
      "  stop: function () { window.__stopped = true; }",
      "};",
    ].join("\n");
    const { html, messages, listeners, sandboxWindow } = runDocument({ epoch: 7 }, hostileScript);
    expect(html).toContain(`<meta http-equiv="Content-Security-Policy" content="${CSP}">`);
    expect(html.match(/<\/script>/g)).toHaveLength(1);
    expect(html).not.toContain("</script><script>");
    expect(html).not.toContain("</SCRIPT>");
    expect(html).toContain("window.AICodevWindowPreviewStream.start(");
    expect(html).toContain('{"epoch":7}');

    expect(sandboxWindow["__configuration"]).toEqual({ epoch: 7 });
    expect(sandboxWindow["__probe"]).toBe("</script><script>alert(1)</script>");
    expect(sandboxWindow["__upper"]).toBe("</script>");
    expect(messages).toEqual([]);

    listeners.get("error")?.();
    listeners.get("unhandledrejection")?.();
    listeners.get("error")?.();
    expect(messages).toEqual([{ type: "error", code: "offer_failed", detail: "page_error" }]);
    expect(sandboxWindow["__stopped"]).toBe(true);
  });

  it("never passes extra configuration fields into the page", () => {
    const configuration = {
      epoch: 9,
      extra: "</script><script>alert(1)</script>",
    } as unknown as WindowPreviewStreamConfiguration;
    const { html, sandboxWindow } = runDocument(configuration, "var noop = 1;");
    expect(html).toContain('{"epoch":9}');
    expect(html).not.toContain("extra");
    expect(html).not.toContain("alert(1)");
    expect(sandboxWindow["__configuration"]).toEqual({ epoch: 9 });
  });

  it("reports offer_failed when the page script did not load", () => {
    const { messages, sandboxWindow } = runDocument({ epoch: 7 }, "", { withStart: false });
    expect(messages).toEqual([{ type: "error", code: "offer_failed", detail: "page_error" }]);
    expect(sandboxWindow["__stopped"]).toBeUndefined();
  });

  it("rejects configuration epochs outside non-negative safe integers", () => {
    for (const epoch of [
      -1,
      1.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.MAX_SAFE_INTEGER + 1,
      "7",
      null,
      undefined,
    ]) {
      expect(() =>
        windowPreviewStreamDocument(
          { epoch } as unknown as WindowPreviewStreamConfiguration,
          "var noop = 1;",
        ),
      ).toThrow(RangeError);
    }
  });
});

describe("window preview stream message parser", () => {
  it("accepts the stable offer, first-frame, and error shapes", () => {
    expect(
      windowPreviewStreamMessage(
        JSON.stringify({ type: "offer", epoch: 7, sdp: "v=0\r\nm=video 9 UDP/TLS/RTP/SAVPF 96" }),
      ),
    ).toEqual({ type: "offer", epoch: 7, sdp: "v=0\r\nm=video 9 UDP/TLS/RTP/SAVPF 96" });
    expect(windowPreviewStreamMessage('{"type":"first-frame"}')).toEqual({
      type: "first-frame",
    });
    expect(windowPreviewStreamMessage('{"type":"first-frame","epoch":0}')).toEqual({
      type: "first-frame",
      epoch: 0,
    });
    for (const code of WINDOW_PREVIEW_STREAM_ERROR_CODES) {
      expect(windowPreviewStreamMessage(JSON.stringify({ type: "error", code }))).toEqual({
        type: "error",
        code,
      });
    }
    expect(
      windowPreviewStreamMessage(
        JSON.stringify({ type: "error", code: "offer_failed", detail: "page_error" }),
      ),
    ).toEqual({ type: "error", code: "offer_failed", detail: "page_error" });
    expect(
      windowPreviewStreamMessage(
        JSON.stringify({
          type: "error",
          code: "media_failed",
          detail: "d".repeat(WINDOW_PREVIEW_STREAM_MAX_DETAIL_BYTES),
        }),
      ),
    ).toEqual({
      type: "error",
      code: "media_failed",
      detail: "d".repeat(WINDOW_PREVIEW_STREAM_MAX_DETAIL_BYTES),
    });
    expect(
      windowPreviewStreamMessage(
        JSON.stringify({ type: "offer", epoch: Number.MAX_SAFE_INTEGER, sdp: "v=0" }),
      ),
    ).toEqual({ type: "offer", epoch: Number.MAX_SAFE_INTEGER, sdp: "v=0" });
  });

  it("rejects malformed JSON, unknown message types, and bad fields", () => {
    const invalid: readonly string[] = [
      "{",
      "null",
      "true",
      "[]",
      '"offer"',
      '{"type":"unknown"}',
      '{"type":"offer"}',
      '{"type":"offer","epoch":7}',
      '{"type":"offer","epoch":7,"sdp":"   "}',
      '{"type":"offer","epoch":7,"sdp":42}',
      '{"type":"offer","epoch":-1,"sdp":"v=0"}',
      '{"type":"offer","epoch":1.5,"sdp":"v=0"}',
      '{"type":"offer","epoch":"7","sdp":"v=0"}',
      '{"type":"offer","epoch":null,"sdp":"v=0"}',
      '{"type":"offer","epoch":9007199254740992,"sdp":"v=0"}',
      '{"type":"first-frame","epoch":-1}',
      '{"type":"first-frame","epoch":1.5}',
      '{"type":"first-frame","epoch":null}',
      '{"type":"error"}',
      '{"type":"error","code":"unknown"}',
      '{"type":"error","code":1}',
      '{"type":"error","code":"offer_failed","detail":1}',
    ];
    for (const data of invalid) {
      expect(windowPreviewStreamMessage(data), data).toBeNull();
    }
    expect(
      windowPreviewStreamMessage(
        JSON.stringify({
          type: "error",
          code: "offer_failed",
          detail: "d".repeat(WINDOW_PREVIEW_STREAM_MAX_DETAIL_BYTES + 1),
        }),
      ),
    ).toBeNull();
  });

  it("bounds SDP by UTF-8 bytes", () => {
    const asciiMax = "a".repeat(WINDOW_PREVIEW_STREAM_MAX_SDP_BYTES);
    expect(
      windowPreviewStreamMessage(JSON.stringify({ type: "offer", epoch: 1, sdp: asciiMax })),
    ).not.toBeNull();
    expect(
      windowPreviewStreamMessage(JSON.stringify({ type: "offer", epoch: 1, sdp: `${asciiMax}a` })),
    ).toBeNull();
    const multibyteMax = "é".repeat(WINDOW_PREVIEW_STREAM_MAX_SDP_BYTES / 2);
    expect(
      windowPreviewStreamMessage(JSON.stringify({ type: "offer", epoch: 1, sdp: multibyteMax })),
    ).not.toBeNull();
    expect(
      windowPreviewStreamMessage(
        JSON.stringify({ type: "offer", epoch: 1, sdp: `${multibyteMax}a` }),
      ),
    ).toBeNull();
  });
});

describe("window preview stream bridge validators", () => {
  it("validates epochs as non-negative safe integers", () => {
    expect(isWindowPreviewStreamEpoch(0)).toBe(true);
    expect(isWindowPreviewStreamEpoch(1)).toBe(true);
    expect(isWindowPreviewStreamEpoch(Number.MAX_SAFE_INTEGER)).toBe(true);
    for (const value of [-1, 1.5, Number.NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, "1", null]) {
      expect(isWindowPreviewStreamEpoch(value), String(value)).toBe(false);
    }
  });

  it("validates SDP and ICE candidate byte bounds", () => {
    expect(isWindowPreviewStreamSdp("v=0\r\n")).toBe(true);
    expect(isWindowPreviewStreamSdp("   ")).toBe(false);
    expect(isWindowPreviewStreamSdp("a".repeat(WINDOW_PREVIEW_STREAM_MAX_SDP_BYTES))).toBe(true);
    expect(isWindowPreviewStreamSdp("a".repeat(WINDOW_PREVIEW_STREAM_MAX_SDP_BYTES + 1))).toBe(
      false,
    );
    expect(isWindowPreviewStreamIceCandidate("candidate:host")).toBe(true);
    expect(isWindowPreviewStreamIceCandidate("c".repeat(WINDOW_PREVIEW_STREAM_MAX_ICE_BYTES))).toBe(
      true,
    );
    expect(
      isWindowPreviewStreamIceCandidate("c".repeat(WINDOW_PREVIEW_STREAM_MAX_ICE_BYTES + 1)),
    ).toBe(false);
    expect(isWindowPreviewStreamIceCandidate("\n")).toBe(false);
    expect(isWindowPreviewStreamIceCandidate(7)).toBe(false);
  });

  it("validates reject reasons and the stable error code union", () => {
    expect(isWindowPreviewStreamRejectReason("invalid_offer")).toBe(true);
    expect(
      isWindowPreviewStreamRejectReason("r".repeat(WINDOW_PREVIEW_STREAM_MAX_REASON_BYTES)),
    ).toBe(true);
    expect(
      isWindowPreviewStreamRejectReason("r".repeat(WINDOW_PREVIEW_STREAM_MAX_REASON_BYTES + 1)),
    ).toBe(false);
    expect(isWindowPreviewStreamRejectReason(1)).toBe(false);
    expect(WINDOW_PREVIEW_STREAM_ERROR_CODES).toEqual([
      "unsupported",
      "offer_failed",
      "media_failed",
      "connection_failed",
    ]);
    for (const code of WINDOW_PREVIEW_STREAM_ERROR_CODES) {
      expect(isWindowPreviewStreamErrorCode(code)).toBe(true);
    }
    expect(isWindowPreviewStreamErrorCode("internal_error")).toBe(false);
  });
});

describe("window preview stream injection commands", () => {
  it("serializes validated values and keeps payload text inside JSON strings", () => {
    const acceptAnswer = vi.fn();
    const addIce = vi.fn();
    const reject = vi.fn();
    const setPaused = vi.fn();
    const setViewTransform = vi.fn();
    const stop = vi.fn();
    const sandboxWindow = {
      AICodevWindowPreviewStream: {
        acceptAnswer,
        addIce,
        reject,
        setPaused,
        setViewTransform,
        stop,
      },
      __injected: false,
    };
    const run = (command: unknown) => {
      const code = windowPreviewStreamInjection(7, command);
      expect(code).not.toBeNull();
      NodeVM.runInNewContext(`${code ?? ""};`, { window: sandboxWindow });
      return code;
    };

    const hostileSdp = 'v=0\r\n"); window.__injected = true; //';
    expect(run({ method: "answer", epoch: 7, sdp: hostileSdp })).toBe(
      `window.AICodevWindowPreviewStream?.acceptAnswer(${JSON.stringify({ epoch: 7, sdp: hostileSdp })})`,
    );
    expect(acceptAnswer).toHaveBeenCalledWith({ epoch: 7, sdp: hostileSdp });
    run({ method: "ice", epoch: 7, candidate: 'candidate:1 "quoted"' });
    expect(addIce).toHaveBeenCalledWith({ epoch: 7, candidate: 'candidate:1 "quoted"' });
    run({ method: "reject", epoch: 7, reason: "invalid_offer" });
    expect(reject).toHaveBeenCalledWith({ epoch: 7, reason: "invalid_offer" });
    run({ method: "setPaused", paused: true });
    expect(setPaused).toHaveBeenCalledWith(true);
    run({ method: "setViewTransform", scale: 2, offsetX: 100, offsetY: 50 });
    expect(setViewTransform).toHaveBeenCalledWith({ scale: 2, offsetX: 100, offsetY: 50 });
    expect(sandboxWindow.__injected).toBe(false);
    expect(run({ method: "stop" })).toBe("window.AICodevWindowPreviewStream?.stop()");
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it("rejects stale epochs and invalid payloads", () => {
    expect(windowPreviewStreamInjection(-1, { method: "stop" })).toBeNull();
    expect(windowPreviewStreamInjection(1.5, { method: "stop" })).toBeNull();
    expect(windowPreviewStreamInjection(7, null)).toBeNull();
    expect(windowPreviewStreamInjection(7, "stop")).toBeNull();
    expect(windowPreviewStreamInjection(7, { method: "unknown" })).toBeNull();
    expect(windowPreviewStreamInjection(7, { method: "answer", epoch: 6, sdp: "v=0" })).toBeNull();
    expect(
      windowPreviewStreamInjection(7, { method: "answer", epoch: "7", sdp: "v=0" }),
    ).toBeNull();
    expect(windowPreviewStreamInjection(7, { method: "answer", epoch: 7, sdp: "   " })).toBeNull();
    expect(
      windowPreviewStreamInjection(7, {
        method: "answer",
        epoch: 7,
        sdp: "a".repeat(WINDOW_PREVIEW_STREAM_MAX_SDP_BYTES + 1),
      }),
    ).toBeNull();
    expect(
      windowPreviewStreamInjection(7, { method: "ice", epoch: 6, candidate: "candidate:x" }),
    ).toBeNull();
    expect(windowPreviewStreamInjection(7, { method: "ice", epoch: 7, candidate: "" })).toBeNull();
    expect(
      windowPreviewStreamInjection(7, {
        method: "ice",
        epoch: 7,
        candidate: "c".repeat(WINDOW_PREVIEW_STREAM_MAX_ICE_BYTES + 1),
      }),
    ).toBeNull();
    expect(
      windowPreviewStreamInjection(7, {
        method: "reject",
        epoch: 6,
        reason: "invalid_offer",
      }),
    ).toBeNull();
    expect(windowPreviewStreamInjection(7, { method: "reject", epoch: 7, reason: 1 })).toBeNull();
    expect(windowPreviewStreamInjection(7, { method: "setPaused", paused: "true" })).toBeNull();
    expect(
      windowPreviewStreamInjection(7, {
        method: "setViewTransform",
        scale: 2,
        offsetX: 0,
        offsetY: 0,
      }),
    ).not.toBeNull();
    for (const invalid of [
      { scale: 0.5, offsetX: 0, offsetY: 0 },
      { scale: 4.1, offsetX: 0, offsetY: 0 },
      { scale: Number.NaN, offsetX: 0, offsetY: 0 },
      { scale: Number.POSITIVE_INFINITY, offsetX: 0, offsetY: 0 },
      { scale: 2, offsetX: 10_001, offsetY: 0 },
      { scale: "2", offsetX: 0, offsetY: 0 },
      { scale: 2, offsetX: 0 },
    ]) {
      expect(
        windowPreviewStreamInjection(7, { method: "setViewTransform", ...invalid }),
      ).toBeNull();
    }
  });
});
