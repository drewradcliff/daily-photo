/** @type {import('next').NextConfig} */
const nextConfig = {
  // Keep Clerk rewrites on the original host when bound to a loopback IP.
  skipProxyUrlNormalize: true,
  // Private images need the viewer's session and must bypass the optimizer cache.
  images: { unoptimized: true },
};

export default nextConfig;
