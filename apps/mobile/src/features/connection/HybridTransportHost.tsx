import script from "@aicodev/mobile-hybrid-transport";
import { useEffect, useRef } from "react";
import { View } from "react-native";
import { WebView } from "react-native-webview";

import {
  attachHybridTransportSender,
  handleHybridTransportHostMessage,
  markHybridTransportHostReady,
  markHybridTransportHostUnavailable,
} from "../../native/hybridTransportWebRtc";

const CSP = "default-src 'none'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'";
const safeScript = script.replace(/<\/script/gi, "<\\/script");
const documentHtml = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="${CSP}"></head><body><script>${safeScript}</script></body></html>`;
const source = { html: documentHtml };
const hiddenStyle = {
  position: "absolute" as const,
  left: 0,
  top: 0,
  width: 1,
  height: 1,
  opacity: 0.01,
};

/**
 * Hosts the Chromium WebRTC peer in a mounted WebView so the JS runtime only bridges RPC frames
 * over the ordered data channel. It stays at the app root across navigation and never renders UI.
 */
export function HybridTransportHost() {
  const webView = useRef<WebView<object>>(null);
  const loaded = useRef(false);
  // oxlint-disable-next-line aicodev/no-unreasoned-state-sync -- connects the native WebRTC provider to the WebView's injection channel for this host's lifetime
  useEffect(() => {
    const detach = attachHybridTransportSender((code) => {
      webView.current?.injectJavaScript(code);
    });
    if (loaded.current) markHybridTransportHostReady();
    return () => {
      detach();
      markHybridTransportHostUnavailable();
    };
  }, []);
  return (
    <View
      style={hiddenStyle}
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <WebView<object>
        ref={webView}
        source={source}
        originWhitelist={["*"]}
        javaScriptEnabled
        domStorageEnabled={false}
        cacheEnabled={false}
        allowFileAccess={false}
        allowFileAccessFromFileURLs={false}
        allowUniversalAccessFromFileURLs={false}
        setSupportMultipleWindows={false}
        javaScriptCanOpenWindowsAutomatically={false}
        onShouldStartLoadWithRequest={(request) => request.url === "about:blank"}
        onLoadEnd={() => {
          loaded.current = true;
          markHybridTransportHostReady();
        }}
        onMessage={(event) => handleHybridTransportHostMessage(event.nativeEvent.data)}
        onError={() => markHybridTransportHostUnavailable()}
        onHttpError={() => markHybridTransportHostUnavailable()}
        onRenderProcessGone={() => markHybridTransportHostUnavailable()}
        style={{ flex: 1, backgroundColor: "transparent" }}
      />
    </View>
  );
}
