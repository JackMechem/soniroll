import type { MetadataRoute } from "next";

const SITE = process.env.NEXT_PUBLIC_SITE_URL ?? "https://www.soniroll.com";

/** `/robots.txt`: the tools and public pages can be indexed; signed-in-only pages can't. */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: ["/api/", "/admin", "/account", "/settings", "/reset-password", "/files/", "/lessons/", "/shed-log/"],
    },
    sitemap: `${SITE}/sitemap.xml`,
  };
}
