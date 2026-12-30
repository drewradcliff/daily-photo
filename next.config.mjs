/** @type {import('next').NextConfig} */
const nextConfig = {
  // Keep Clerk rewrites on the original host when bound to a loopback IP.
  skipProxyUrlNormalize: true,
  // Private images need the viewer's session and must bypass the optimizer cache.
  images: { unoptimized: true },
  async headers() {
    const noindex = { key: "X-Robots-Tag", value: "noindex, nofollow" };
    return [
      ...["/upload", "/album"].map((source) => ({
        source,
        headers: [
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "Cache-Control", value: "private, no-store" },
          noindex,
        ],
      })),
      { source: "/api/guest-album/:path*", headers: [noindex] },
    ];
  },
};

export default nextConfig;
