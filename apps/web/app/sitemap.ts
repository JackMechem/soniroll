import type { MetadataRoute } from "next";
import { NAV_LINKS_DATA } from "@jam-practice/core/navLinks";

const SITE = process.env.NEXT_PUBLIC_SITE_URL ?? "https://www.soniroll.com";

/** `/sitemap.xml`: the landing page, every tool (they all work signed out) and the public pages. */
export default function sitemap(): MetadataRoute.Sitemap {
  const pages = ["/", ...NAV_LINKS_DATA.map((l) => l.href), "/help", "/changelog", "/download", "/mobile", "/plans", "/support", "/credits", "/privacy", "/terms"];
  return [...new Set(pages)].map((path) => ({ url: `${SITE}${path === "/" ? "" : path}`, priority: path === "/" ? 1 : 0.7 }));
}
