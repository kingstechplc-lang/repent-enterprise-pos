import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  /* exceljs (Excel report export) is a CJS Node package with dynamic
     requires — load it from node_modules instead of bundling. */
  serverExternalPackages: ["exceljs"],
  /* config options here */
  typescript: {
    ignoreBuildErrors: true,
  },
  reactStrictMode: false,
};

export default nextConfig;
