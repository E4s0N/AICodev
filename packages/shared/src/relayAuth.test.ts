import { describe, expect, it } from "vite-plus/test";

import {
  clerkFrontendApiHostnameFromPublishableKey,
  clerkFrontendApiUrlFromPublishableKey,
} from "./relayAuth.ts";

const clerkPublishableKey = (hostname: string): string => `pk_test_${btoa(`${hostname}$`)}`;

describe("Clerk relay auth", () => {
  it("derives a custom Frontend API hostname from a Clerk publishable key", () => {
    expect(
      clerkFrontendApiHostnameFromPublishableKey(clerkPublishableKey("clerk.aicodev.cn")),
    ).toBe("clerk.aicodev.cn");
    expect(clerkFrontendApiUrlFromPublishableKey(clerkPublishableKey("clerk.aicodev.cn"))).toBe(
      "https://clerk.aicodev.cn",
    );
  });
});
