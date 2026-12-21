import * as Option from "effect/Option";

export type JoinPath = (first: string, ...segments: string[]) => string;

function normalizeConfiguredBaseDir(aicodevHome: Option.Option<string>): Option.Option<string> {
  if (Option.isNone(aicodevHome)) {
    return Option.none();
  }
  const trimmed = aicodevHome.value.trim();
  return trimmed.length > 0 ? Option.some(trimmed) : Option.none();
}

export function resolveDesktopBaseDir(input: {
  readonly homeDirectory: string;
  readonly joinPath: JoinPath;
  readonly aicodevHome: Option.Option<string>;
}): string {
  return Option.getOrElse(normalizeConfiguredBaseDir(input.aicodevHome), () =>
    input.joinPath(input.homeDirectory, ".aicodev"),
  );
}

export function resolveDesktopStateDir(input: {
  readonly baseDir: string;
  readonly isDevelopment: boolean;
  readonly joinPath: JoinPath;
  readonly aicodevHome: Option.Option<string>;
}): string {
  const useDevSubdir =
    input.isDevelopment && Option.isNone(normalizeConfiguredBaseDir(input.aicodevHome));
  return input.joinPath(input.baseDir, useDevSubdir ? "dev" : "userdata");
}
