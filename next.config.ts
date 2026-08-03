import path from "node:path";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The dev overlay's default bottom-left position sits directly on top of the
  // sidebar's Light/Dark switch. Compile and runtime errors still surface.
  devIndicators: false,
  turbopack: {
    root: path.join(__dirname),
  },
};

export default nextConfig;
