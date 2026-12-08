/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  outputFileTracingRoot: import.meta.dirname,
  // A build can be pointed at its own directory so it does not fight a dev
  // server that is already using `.next`.
  distDir: process.env.NEXT_DIST_DIR || '.next',
};

export default nextConfig;
