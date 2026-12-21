import type { APIRoute } from "astro";

import { absoluteUrl } from "../lib/seo";

export const GET: APIRoute = () =>
  new Response(`User-agent: *
Allow: /

Sitemap: ${absoluteUrl("/sitemap.xml")}
Sitemap: ${absoluteUrl("/docs/sitemap.xml")}
`);
