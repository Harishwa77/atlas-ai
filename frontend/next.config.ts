import type { NextConfig } from "next";

const backendOrigin = process.env.ATLAS_BACKEND_ORIGIN?.replace(/\/$/, "");

const nextConfig: NextConfig = {
  /* config options here */
  output: "standalone",
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  ...(backendOrigin
    ? {
        async rewrites() {
          return {
            fallback: [
              { source: "/api/:path*", destination: `${backendOrigin}/api/:path*` },
              { source: "/agent-manifest.json", destination: `${backendOrigin}/agent-manifest.json` },
              { source: "/.well-known/:path*", destination: `${backendOrigin}/.well-known/:path*` },
            ],
          };
        },
      }
    : {}),
};

export default nextConfig;
