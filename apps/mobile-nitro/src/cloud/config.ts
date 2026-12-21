export const CLERK_PUBLISHABLE_KEY: string = "";
export const CLERK_RELAY_JWT_TEMPLATE = "aicodev-relay";
export const RELAY_URL: string = "";
export const cloudConfigured =
  CLERK_PUBLISHABLE_KEY.trim() !== "" &&
  CLERK_RELAY_JWT_TEMPLATE.trim() !== "" &&
  RELAY_URL.trim() !== "";
