import { Android, iOS, type HybridObject } from "nitro-core";

export * from "#nitro/AICodevWebSocket";

/** Native WebSocket supporting custom HTTP handshake headers (e.g. Authorization: Bearer). */
@iOS({ language: "swift", implementation: { className: "HybridAICodevWebSocket" } })
@Android({ language: "kotlin", implementation: { className: "HybridAICodevWebSocket" } })
export declare class AICodevWebSocket extends HybridObject {
  public constructor(url: string, headers: Record<string, string>);

  send(data: string | ArrayBuffer): Promise<void>;
  close(): void;
  setOnOpened(listener: (() => void) | undefined): void;
  setOnMessage(listener: ((data: string | ArrayBuffer) => void) | undefined): void;
  setOnError(listener: ((message: string) => void) | undefined): void;
  setOnClosed(listener: (() => void) | undefined): void;
}
