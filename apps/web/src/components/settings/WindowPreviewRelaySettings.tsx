import type {
  WindowPreviewIce,
  WindowPreviewRelayResult,
  WindowPreviewPolicy,
} from "@aicodev/contracts";
import { useGT } from "gt-react";
import { useStableCallback } from "~/hooks/useStableCallback";
import { useEffect, useState } from "react";
import { Button } from "../ui/button";
import { Textarea } from "../ui/textarea";
import { Input } from "../ui/input";
import { Switch } from "../ui/switch";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { SettingsSection, SettingsRow } from "./settingsLayout";

async function testRelay(ice: WindowPreviewIce) {
  const peer = new RTCPeerConnection({ iceServers: [...ice.iceServers] });
  try {
    const target = ice.iceServers.some((server) => server.urls.startsWith("turn"))
      ? "relay"
      : "srflx";
    peer.createDataChannel("test");
    return await new Promise<boolean>((resolve, reject) => {
      const finish = (ok: boolean) => {
        window.clearTimeout(timer);
        resolve(ok);
      };
      const timer = window.setTimeout(() => finish(false), 10000);
      peer.onicecandidate = ({ candidate }) => {
        if (candidate?.type === target) finish(true);
        else if (candidate === null) finish(false);
      };
      void peer
        .createOffer()
        .then((offer) => peer.setLocalDescription(offer))
        .catch((error: unknown) => {
          window.clearTimeout(timer);
          reject(error);
        });
    });
  } finally {
    peer.close();
  }
}

export function WindowPreviewRelaySettings() {
  const gt = useGT();
  const api = window.desktopBridge?.windowPreview;
  const [saved, setSaved] = useState<WindowPreviewRelayResult>();
  const [urls, setUrls] = useState("");
  const [secret, setSecret] = useState("");
  const [enabled, setEnabled] = useState(false);
  const [policy, setPolicy] = useState<WindowPreviewPolicy>("auto");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const load = useStableCallback((result: WindowPreviewRelayResult) => {
    setSaved(result);
    setUrls(result.settings.urls.join("\n"));
    setEnabled(result.settings.enabled);
    setPolicy(result.settings.policy);
    setSecret("");
  });
  // oxlint-disable-next-line aicodev/no-unreasoned-state-sync -- desktop-only settings are stored outside the web client.
  useEffect(() => {
    let active = true;
    void api?.relay({ type: "read" }).then(
      (value) => {
        if (active) load(value);
      },
      () => {
        if (active) setStatus(gt`Could not read relay settings`);
      },
    );
    return () => {
      active = false;
    };
  }, [api, gt, load]);
  if (!api) return null;
  const dirty =
    saved &&
    (secret !== "" ||
      urls !== saved.settings.urls.join("\n") ||
      enabled !== saved.settings.enabled ||
      policy !== saved.settings.policy);
  const run = async (test: boolean) => {
    setBusy(true);
    setStatus("");
    try {
      if (test) {
        const result = await api.relay({ type: "test" });
        if (!result.testIce || !(await testRelay(result.testIce))) throw new Error("ICE");
        setStatus(gt`ICE candidate received`);
      } else {
        const settings = {
          enabled,
          policy,
          urls: urls
            .split(/\r?\n/)
            .map((line) => line.trim())
            .filter(Boolean),
        };
        load(await api.relay({ type: "save", settings, ...(secret ? { secret } : {}) }));
        setStatus(gt`Saved for new previews`);
      }
    } catch {
      setStatus(test ? gt`Relay test failed` : gt`Check the server URLs and shared secret`);
    } finally {
      setBusy(false);
    }
  };
  const labels = { auto: gt`Prefer direct`, direct: gt`Direct only`, relay: gt`Relay only` };
  return (
    <SettingsSection id="window-preview-relay" title={gt`Video relay`}>
      <SettingsRow
        title={gt`Use STUN and TURN`}
        description={gt`Mobile previews inherit this computer’s settings. Changes apply to new connections.`}
        control={
          <Switch
            aria-label={gt`Use STUN and TURN`}
            checked={enabled}
            disabled={!saved || busy}
            onCheckedChange={setEnabled}
          />
        }
      />
      {enabled ? (
        <>
          <SettingsRow
            title={gt`Default connection policy`}
            control={
              <Select
                value={policy}
                disabled={busy}
                onValueChange={(value) => {
                  if (value === "auto" || value === "direct" || value === "relay") setPolicy(value);
                }}
              >
                <SelectTrigger aria-label={gt`Default connection policy`}>
                  <SelectValue>{labels[policy]}</SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  {(["auto", "direct", "relay"] as const).map((key) => (
                    <SelectItem key={key} value={key}>
                      {labels[key]}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            }
          />
          <SettingsRow
            title={gt`ICE server URLs`}
            description={gt`One STUN or TURN URL per line, up to eight.`}
          >
            <Textarea
              aria-label={gt`ICE server URLs`}
              disabled={busy}
              spellCheck={false}
              rows={3}
              className="w-full"
              placeholder={
                "stun:turn.example.net:3478\nturn:turn.example.net:3478?transport=udp\nturn:turn.example.net:3478?transport=tcp"
              }
              value={urls}
              onChange={(e) => setUrls(e.target.value)}
            />
          </SettingsRow>
          <SettingsRow
            title={gt`Coturn shared secret`}
            description={gt`Use at least 32 characters. Leave blank to keep the saved secret.`}
            control={
              <Input
                aria-label={gt`Coturn shared secret`}
                type="password"
                autoComplete="new-password"
                disabled={busy}
                value={secret}
                placeholder={saved?.hasSecret ? "••••••••" : ""}
                onChange={(e) => setSecret(e.target.value)}
              />
            }
          />
        </>
      ) : null}
      <div className="flex flex-wrap items-center justify-end gap-2 px-4 py-3">
        <span role="status" className="mr-auto text-xs text-muted-foreground">
          {busy ? gt`Working…` : status}
        </span>
        {enabled ? (
          <Button
            size="sm"
            variant="outline"
            disabled={busy || !saved || !!dirty}
            onClick={() => void run(true)}
          >{gt`Test connection`}</Button>
        ) : null}
        <Button
          size="sm"
          disabled={busy || !dirty}
          onClick={() => void run(false)}
        >{gt`Save`}</Button>
      </div>
    </SettingsSection>
  );
}
