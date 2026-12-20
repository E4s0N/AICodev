import * as FileSystem from "effect/FileSystem";
import * as Exit from "effect/Exit";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import {
  AICODEV_PROJECT_FILE_NAME,
  AICODEV_PROJECT_FILE_SCHEMA_URL,
  PROJECT_FILE_NAMES,
  T3_PROJECT_FILE_NAME,
  T3ProjectFile,
} from "@aicodev/contracts";
import * as Effect from "effect/Effect";

import { fromLenientJson } from "./schemaJson.ts";

export const T3ProjectFileFromJson = fromLenientJson(T3ProjectFile);

const decodeT3ProjectFile = Schema.decodeExit(T3ProjectFileFromJson);

export function parseT3ProjectFile(contents: string): T3ProjectFile | null {
  const decoded = decodeT3ProjectFile(contents);
  return Exit.isSuccess(decoded) ? decoded.value : null;
}

export const readProjectFileFromDirectory = Effect.fn("projectFile.readFromDirectory")(function* (
  workspaceRoot: string,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  for (const fileName of PROJECT_FILE_NAMES) {
    const filePath = path.join(workspaceRoot, fileName);
    const info = yield* fileSystem.stat(filePath).pipe(
      Effect.catchTags({
        PlatformError: (error) =>
          error.reason._tag === "NotFound" ? Effect.succeed(null) : Effect.fail(error),
      }),
    );
    if (info === null || info.type !== "File") continue;
    if (fileName === AICODEV_PROJECT_FILE_NAME) {
      const legacyPath = path.join(workspaceRoot, T3_PROJECT_FILE_NAME);
      if (yield* fileSystem.exists(legacyPath).pipe(Effect.orElseSucceed(() => false))) {
        yield* Effect.logWarning(
          "Both aicodev.json and t3.json exist; using aicodev.json and ignoring t3.json.",
          { workspaceRoot },
        );
      }
    }
    return { fileName, filePath, contents: yield* fileSystem.readFileString(filePath) };
  }
  return null;
});

export function buildT3ProjectFileJsonSchema(): Record<string, unknown> {
  const document = Schema.toJsonSchemaDocument(T3ProjectFile, { onExcessProperty: "error" });
  const jsonSchema: Record<string, unknown> = {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    $id: AICODEV_PROJECT_FILE_SCHEMA_URL,
    ...document.schema,
  };
  if (document.definitions && Object.keys(document.definitions).length > 0) {
    jsonSchema.$defs = document.definitions;
  }
  return jsonSchema;
}
