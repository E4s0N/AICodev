import type { NetworkSample } from "@aicodev/client-runtime/windowPreview/network";
import windowPreviewStreamScript from "@aicodev/mobile-window-preview-stream";
import {
  useEffect,
  forwardRef,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  type RefObject,
} from "react";
import { View } from "react-native";
import { WebView } from "react-native-webview";

import {
  isWindowPreviewStreamEpoch,
  windowPreviewStreamDocument,
  windowPreviewStreamInjection,
  windowPreviewStreamMessage,
} from "./window-preview-stream-document";
import { WINDOW_PREVIEW_FIT_VIEW, type WindowPreviewLocalView } from "./windowPreviewLocalView";

export type WindowPreviewStreamErrorCode =
  | "unsupported"
  | "offer_failed"
  | "media_failed"
  | "connection_failed";

export interface WindowPreviewStreamWebViewHandle {
  answer(input: { epoch: number; sdp: string }): void;
  ice(input: { epoch: number; candidate: string }): void;
  reject(input: { epoch: number; reason: string }): void;
  setPaused(paused: boolean): void;
  restartIce(): void;
  stop(): void;
}

export interface WindowPreviewStreamWebViewProps {
  ice?: import("@aicodev/contracts").WindowPreviewIce | undefined;
  epoch: number;
  localView?: WindowPreviewLocalView;
  onOffer: (sdp: string) => void;
  onNetwork: (sample: NetworkSample) => void;
  onFirstFrame: () => void;
  onError: (code: WindowPreviewStreamErrorCode) => void;
}

const BLACK_BACKGROUND = "#000";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

export const WindowPreviewStreamWebView = forwardRef<
  WindowPreviewStreamWebViewHandle,
  WindowPreviewStreamWebViewProps
>(function WindowPreviewStreamWebView(
  { epoch, ice, localView = WINDOW_PREVIEW_FIT_VIEW, onOffer, onNetwork, onFirstFrame, onError },
  ref,
) {
  const webView = useRef<WebView<object>>(null);
  const validEpoch = isWindowPreviewStreamEpoch(epoch);
  const source = useMemo(
    () =>
      validEpoch
        ? { html: windowPreviewStreamDocument({ epoch, ice }, windowPreviewStreamScript) }
        : null,
    [epoch, validEpoch, ice],
  );
  useImperativeHandle(ref, () => {
    const inject = (command: unknown) => {
      const code = windowPreviewStreamInjection(epoch, command);
      if (code !== null) webView.current?.injectJavaScript(`${code}; true;`);
    };
    return {
      answer(input) {
        if (!isRecord(input)) return;
        inject({ method: "answer", epoch: input["epoch"], sdp: input["sdp"] });
      },
      ice(input) {
        if (!isRecord(input)) return;
        inject({ method: "ice", epoch: input["epoch"], candidate: input["candidate"] });
      },
      reject(input) {
        if (!isRecord(input)) return;
        inject({ method: "reject", epoch: input["epoch"], reason: input["reason"] });
      },
      setPaused(paused) {
        inject({ method: "setPaused", paused });
      },
      restartIce() {
        inject({ method: "restartIce" });
      },
      stop() {
        inject({ method: "stop" });
      },
    };
  }, [epoch]);
  if (!validEpoch || source === null) {
    return <View style={{ flex: 1, backgroundColor: BLACK_BACKGROUND }} />;
  }
  return (
    <WindowPreviewStreamDocumentView
      key={epoch}
      epoch={epoch}
      source={source}
      localView={localView}
      webView={webView}
      onOffer={onOffer}
      onNetwork={onNetwork}
      onFirstFrame={onFirstFrame}
      onError={onError}
    />
  );
});

function WindowPreviewStreamDocumentView({
  epoch,
  source,
  localView,
  webView,
  onOffer,
  onNetwork,
  onFirstFrame,
  onError,
}: {
  readonly epoch: number;
  readonly source: { readonly html: string };
  readonly localView: WindowPreviewLocalView;
  readonly webView: RefObject<WebView<object> | null>;
  readonly onNetwork: (sample: NetworkSample) => void;
  readonly onOffer: (sdp: string) => void;
  readonly onFirstFrame: () => void;
  readonly onError: (code: WindowPreviewStreamErrorCode) => void;
}) {
  const active = useRef(false);
  const failed = useRef(false);
  const sentTransform = useRef<string | null>(null);
  // oxlint-disable-next-line aicodev/no-unreasoned-state-sync -- pushes local-only zoom/pan into the page video whenever the transform changes
  useEffect(() => {
    if (!active.current) return;
    const atFit = localView.scale === 1 && localView.offsetX === 0 && localView.offsetY === 0;
    const key = `${localView.scale}:${localView.offsetX}:${localView.offsetY}`;
    if (sentTransform.current === null && atFit) return;
    if (sentTransform.current === key) return;
    sentTransform.current = key;
    const code = windowPreviewStreamInjection(epoch, {
      method: "setViewTransform",
      scale: localView.scale,
      offsetX: localView.offsetX,
      offsetY: localView.offsetY,
    });
    if (code !== null) webView.current?.injectJavaScript(`${code}; true;`);
  }, [epoch, localView, webView]);
  // oxlint-disable-next-line aicodev/no-unreasoned-state-sync -- stops the WebView media bridge when this view unmounts
  useLayoutEffect(() => {
    active.current = true;
    const view = webView.current;
    return () => {
      active.current = false;
      view?.injectJavaScript("window.AICodevWindowPreviewStream?.stop(); true;");
    };
  }, [webView]);
  const reportError = (code: WindowPreviewStreamErrorCode) => {
    if (!active.current || failed.current) return;
    failed.current = true;
    onError(code);
  };
  return (
    <View style={{ flex: 1, backgroundColor: BLACK_BACKGROUND }}>
      <WebView<object>
        ref={webView}
        source={source}
        originWhitelist={["*"]}
        scrollEnabled={false}
        bounces={false}
        allowsInlineMediaPlayback
        mediaPlaybackRequiresUserAction={false}
        setSupportMultipleWindows={false}
        javaScriptCanOpenWindowsAutomatically={false}
        allowFileAccess={false}
        allowFileAccessFromFileURLs={false}
        allowUniversalAccessFromFileURLs={false}
        allowsLinkPreview={false}
        cacheEnabled={false}
        domStorageEnabled={false}
        onShouldStartLoadWithRequest={(request) => request.url === "about:blank"}
        onError={() => reportError("offer_failed")}
        onHttpError={() => reportError("offer_failed")}
        onContentProcessDidTerminate={() => reportError("connection_failed")}
        onRenderProcessGone={() => reportError("connection_failed")}
        onMessage={(event) => {
          if (!active.current) return;
          const message = windowPreviewStreamMessage(event.nativeEvent.data);
          if (message === null) return;
          if (message.type === "network") {
            if (!failed.current && message.epoch === epoch) onNetwork(message.sample);
            return;
          }
          if (message.type === "offer") {
            if (failed.current || message.epoch !== epoch) return;
            onOffer(message.sdp);
            return;
          }
          if (message.type === "first-frame") {
            if (failed.current) return;
            if (message.epoch !== undefined && message.epoch !== epoch) return;
            onFirstFrame();
            return;
          }
          reportError(message.code);
        }}
        style={{ flex: 1, backgroundColor: BLACK_BACKGROUND }}
      />
    </View>
  );
}
