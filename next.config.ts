import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  typedRoutes: false,
  // Do not write AGENTS.md into the repo on `next dev` / `next build`.
  agentRules: false,
  experimental: { agentUpgrade: false },
};

export default nextConfig;
