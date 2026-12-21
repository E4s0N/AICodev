import type { APIRoute } from "astro";

import { buildAICodevProjectFileJsonSchema } from "@aicodev/shared/aicodevProjectFile";

export const GET: APIRoute = () =>
  new Response(`${JSON.stringify(buildAICodevProjectFileJsonSchema(), null, 2)}\n`, {
    headers: { "Content-Type": "application/json" },
  });
