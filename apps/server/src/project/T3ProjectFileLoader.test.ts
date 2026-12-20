import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import { expect, it } from "@effect/vitest";

import * as T3ProjectFileLoader from "./T3ProjectFileLoader.ts";

it.layer(NodeServices.layer)("loads aicodev.json and prefers it over a legacy t3.json", (it) => {
  it.effect("reads its configured icon path", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const loader = yield* T3ProjectFileLoader.T3ProjectFileLoader;
      const root = yield* fs.makeTempDirectoryScoped();

      yield* fs.writeFileString(path.join(root, "t3.json"), '{"iconPath":"legacy.svg"}');
      const legacy = yield* loader.load(root);
      expect(Option.getOrUndefined(legacy)?.iconPath).toBe("legacy.svg");

      yield* fs.writeFileString(path.join(root, "aicodev.json"), '{"iconPath":"current.svg"}');
      const current = yield* loader.load(root);
      expect(Option.getOrUndefined(current)?.iconPath).toBe("current.svg");
    }).pipe(Effect.provide(T3ProjectFileLoader.layer)),
  );
});
