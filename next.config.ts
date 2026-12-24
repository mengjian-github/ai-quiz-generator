import type { NextConfig } from "next";

// The build's version id. The build environment names it SHIPSITE_VERSION_ID; the measurement kit
// reads it in the browser as NEXT_PUBLIC_SHIPSITE_VERSION_ID and from the page's shipsite-version
// meta tag (components/PageRenderer.tsx). Both must name the same build or the kit sends none, so
// the id is passed on here once. An empty value is left out: the kit then uses the meta tag alone.
const shipsiteVersionId = process.env.NEXT_PUBLIC_SHIPSITE_VERSION_ID || process.env.SHIPSITE_VERSION_ID || "";

const nextConfig: NextConfig = {
  env: {
    NEXT_PUBLIC_SHIPSITE_VERSION_ID: shipsiteVersionId,
  },
  output: "export",
  distDir: "dist",
  // Route contracts and canonical URLs are normalized to a trailing slash by
  // the engine, so the exported file layout has to match them exactly.
  trailingSlash: true,
  turbopack: {
    root: process.cwd(),
  },
  experimental: {
    cpus: 2,
  },
  images: {
    unoptimized: true,
  },
};

export default nextConfig;
