import type { MetadataRoute } from "next";

// Private app: no crawler may read any of it.
export default function robots(): MetadataRoute.Robots {
  return { rules: [{ userAgent: "*", disallow: "/" }] };
}
