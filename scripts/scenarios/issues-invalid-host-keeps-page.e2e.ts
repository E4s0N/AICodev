import { expect } from "e2e";

import { test, WEB } from "./aicodev.ts";

test(
  "An invalid host filter keeps the Issues page open",
  WEB,
  async ({ aicodev, app, browser }) => {
    await aicodev.project("demo");
    await aicodev.open("/issues?host=true");

    await app.screenshot("issues-invalid-host");
    await expect(browser.locator("h1")).toHaveText("Issues");
  },
);
