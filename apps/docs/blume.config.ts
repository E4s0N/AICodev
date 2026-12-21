import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { defineConfig } from "blume";

const DOCS_ROOT = NodePath.resolve(import.meta.dirname, "../../docs/user");
const site = new URL(process.env.AICODEV_PAGES_URL || "https://aicodev.cn");
const home = site.href.replace(/\/$/, "");

// The sidebar follows the "Documentation index" section of README.md.
function sidebarFromReadme() {
  const readme = NodeFS.readFileSync(NodePath.join(DOCS_ROOT, "README.md"), "utf8");
  const groups: { label: string; items: string[] }[] = [];
  let inIndex = false;
  for (const rawLine of readme.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (/^##\s+Documentation index$/i.test(line)) {
      inIndex = true;
      continue;
    }
    if (!inIndex) continue;
    if (/^##\s/.test(line)) break;
    const heading = /^###\s+(.+)$/.exec(line);
    if (heading?.[1]) {
      groups.push({ label: heading[1], items: [] });
      continue;
    }
    const slug = /^-\s+\[[^\]]+\]\(\.\/([^)#]+)\.md/.exec(line)?.[1];
    if (slug) groups.at(-1)?.items.push(`/${slug}`);
  }
  return ["/", ...groups];
}

export default defineConfig({
  title: "AICodev Docs",
  description:
    "How to install, use, and run AICodev, the open-source control plane for coding agents.",
  logo: { image: "/logo.svg", text: "AICodev", href: home },
  github: { owner: "E4s0N", repo: "AICodev", dir: "apps/docs" },
  theme: { mode: "dark", toggle: false },
  content: { root: DOCS_ROOT },
  navigation: {
    sidebar: sidebarFromReadme(),
    actions: [{ href: `${home}/download`, label: "Download" }],
    // The footer lists GitHub as a text link, like aicodev.cn.
    repo: false,
  },
  // Mirrors the aicodev.cn footer in apps/marketing/src/layouts/Layout.astro.
  footer: {
    copyright: `© ${new Date().getFullYear()} AICodev · MIT licensed`,
    links: [
      { label: "GitHub", href: "https://github.com/E4s0N/AICodev" },
      { label: "Download", href: `${home}/download` },
      { label: "Mobile source", href: "https://github.com/E4s0N/AICodev/tree/main/apps/mobile" },
      { label: "Terms", href: `${home}/terms-of-service` },
      { label: "Privacy", href: `${home}/privacy-policy` },
      { label: "Security", href: `${home}/security-policy` },
    ],
  },
  ai: { openInChat: false },
  feedback: false,
  // apps/marketing serves the site-wide robots.txt.
  seo: { robots: false },
  // Served from apps/marketing's output at aicodev.cn/docs.
  deployment: { site: site.origin, base: `${site.pathname.replace(/\/$/, "")}/docs` },
});
