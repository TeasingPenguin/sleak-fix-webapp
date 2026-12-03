import type { MetadataRoute } from "next";

/** A private tool made of personal links: nothing here should be crawled. */
export default function robots(): MetadataRoute.Robots {
  return { rules: { userAgent: "*", disallow: "/" } };
}
