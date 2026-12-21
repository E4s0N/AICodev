import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import { AICODEV_PROJECT_FILE_NAME, type AICodevProjectFile } from "@aicodev/contracts";
import { AICodevProjectFileFromJson } from "@aicodev/shared/aicodevProjectFile";

const decodeAICodevProjectFileJson = Schema.decodeEffect(AICodevProjectFileFromJson);

export class AICodevProjectFileLoadError extends Schema.TaggedError<AICodevProjectFileLoadError>()(
  "AICodevProjectFileLoadError",
  {
    operation: Schema.Literals(["read", "decode"]),
    workspaceRoot: Schema.String,
    filePath: Schema.String,
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Failed to ${this.operation} the project file at ${this.filePath}.`;
  }
}

export class AICodevProjectFileLoader extends Context.Service<
  AICodevProjectFileLoader,
  {
    /** Never fails; missing/unreadable/invalid files return none, with warnings for invalid files. */
    readonly load: (workspaceRoot: string) => Effect.Effect<Option.Option<AICodevProjectFile>>;
  }
>()("@aicodev/cli/project/AICodevProjectFileLoader") {}

const logAICodevProjectFileLoadError = (error: AICodevProjectFileLoadError) =>
  Effect.logWarning(error).pipe(
    Effect.annotateLogs({
      operation: error.operation,
      workspaceRoot: error.workspaceRoot,
      filePath: error.filePath,
      errorTag: error._tag,
    }),
  );

/** @public */
export const make = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;

  const readCandidate = Effect.fn("AICodevProjectFileLoader.readCandidate")(function* (
    workspaceRoot: string,
    fileName: string,
  ) {
    const filePath = path.join(workspaceRoot, fileName);
    return yield* fileSystem.readFileString(filePath).pipe(
      Effect.map((contents) => ({ filePath, contents })),
      Effect.catchTags({
        PlatformError: (error) =>
          error.reason._tag === "NotFound"
            ? Effect.succeed(null)
            : logAICodevProjectFileLoadError(
                new AICodevProjectFileLoadError({
                  operation: "read",
                  workspaceRoot,
                  filePath,
                  cause: error,
                }),
              ).pipe(Effect.as(null)),
      }),
    );
  });

  const load: AICodevProjectFileLoader["Service"]["load"] = Effect.fn(
    "AICodevProjectFileLoader.load",
  )(function* (workspaceRoot) {
    const selected = yield* readCandidate(workspaceRoot, AICODEV_PROJECT_FILE_NAME);
    if (selected === null) return Option.none<AICodevProjectFile>();
    return yield* decodeAICodevProjectFileJson(selected.contents).pipe(
      Effect.asSome,
      Effect.catchTags({
        SchemaError: (error) =>
          logAICodevProjectFileLoadError(
            new AICodevProjectFileLoadError({
              operation: "decode",
              workspaceRoot,
              filePath: selected.filePath,
              cause: error,
            }),
          ).pipe(Effect.as(Option.none<AICodevProjectFile>())),
      }),
    );
  });

  return AICodevProjectFileLoader.of({ load });
});

export const layer = Layer.effect(AICodevProjectFileLoader, make);
