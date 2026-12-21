export const GITHUB_REPOSITORY_URL = "https://github.com/E4s0N/AICodev";

export const MOBILE_SOURCE_URL = GITHUB_REPOSITORY_URL + "/tree/main/apps/mobile";

export const sitePath = (path: string) => import.meta.env.BASE_URL.replace(/\/$/, "") + path;
