import { expect } from "e2e";

import { test, WEB } from "./aicodev.ts";

test(
  "A seeded thread opens by its link and shows its history",
  WEB,
  async ({ aicodev, app, screen }) => {
    const project = await aicodev.project("demo");
    const thread = await aicodev.thread({
      project,
      title: "Earlier work",
      messages: ["first", "second"],
    });
    await aicodev.open(thread);

    await expect(screen.getByText("second fixture turn complete", { exact: false })).toBeVisible();
    await app.screenshot("thread");
  },
);
