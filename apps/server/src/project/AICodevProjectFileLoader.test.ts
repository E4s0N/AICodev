import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import { expect, it } from "@effect/vitest";

import * as AICodevProjectFileLoader from "./AICodevProjectFileLoader.ts";

it.layer(NodeServices.layer)("loads aicodev.json", (it) => {
  it.effect("reads its configured icon path", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const loader = yield* AICodevProjectFileLoader.AICodevProjectFileLoader;
      const root = yield* fs.makeTempDirectoryScoped();

      expect(Option.isNone(yield* loader.load(root))).toBe(true);

      yield* fs.writeFileString(path.join(root, "aicodev.json"), '{"iconPath":"current.svg"}');
      const current = yield* loader.load(root);
      expect(Option.getOrUndefined(current)?.iconPath).toBe("current.svg");
    }).pipe(Effect.provide(AICodevProjectFileLoader.layer)),
  );
});
