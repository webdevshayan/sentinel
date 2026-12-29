import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  outputFileTracingIncludes: {
    // the tstack skill pack ships with the bundle so agents can load it at runtime
    "/api/**": ["./skills/**/*"],
  },
  serverExternalPackages: ["@libsql/client"],
};

export default nextConfig;
