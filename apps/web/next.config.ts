import type { NextConfig } from "next";
import path from "node:path";

const nextConfig: NextConfig = {
  transpilePackages: ["@sightform/ui"],
  outputFileTracingRoot: path.join(__dirname, "../.."),
  serverExternalPackages: ["@electric-sql/pglite", "pg", "@modelcontextprotocol/sdk"],
};

export default nextConfig;
