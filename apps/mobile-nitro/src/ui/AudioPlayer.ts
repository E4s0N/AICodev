import { AudioPlayer, type AudioPlayerStatus } from "app-aicodevuikit";

export type { AudioPlayerStatus };

export function createAudioPlayer(): AudioPlayer {
  return new AudioPlayer();
}
