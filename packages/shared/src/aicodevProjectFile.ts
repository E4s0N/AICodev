import * as FileSystem from "effect/FileSystem";
import * as Exit from "effect/Exit";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import {
  AICODEV_PROJECT_FILE_NAME,
  AICODEV_PROJECT_FILE_SCHEMA_URL,
  AICodevProjectFile,
} from "@aicodev/contracts";
import * as Effect from "effect/Effect";

import { fromLenientJson } from "./schemaJson.ts";

export const AICodevProjectFileFromJson = fromLenientJson(AICodevProjectFile);

const decodeAICodevProjectFile = Schema.decodeExit(AICodevProjectFileFromJson);

export function parseAICodevProjectFile(contents: string): AICodevProjectFile | null {
  const decoded = decodeAICodevProjectFile(contents);
  return Exit.isSuccess(decoded) ? decoded.value : null;
}

export const readProjectFileFromDirectory = Effect.fn("projectFile.readFromDirectory")(function* (
  workspaceRoot: string,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const fileName = AICODEV_PROJECT_FILE_NAME;
  const filePath = path.join(workspaceRoot, fileName);
  const info = yield* fileSystem.stat(filePath).pipe(
    Effect.catchTags({
      PlatformError: (error) =>
        error.reason._tag === "NotFound" ? Effect.succeed(null) : Effect.fail(error),
    }),
  );
  if (info === null || info.type !== "File") return null;
  return { fileName, filePath, contents: yield* fileSystem.readFileString(filePath) };
});

export function buildAICodevProjectFileJsonSchema(): Record<string, unknown> {
  const document = Schema.toJsonSchemaDocument(AICodevProjectFile, { onExcessProperty: "error" });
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
