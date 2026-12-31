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
      {
        source: "/album",
        // The fragment stays in the address bar. Keep scripts and network
        // requests local. Next needs inline hydration and dev-only eval.
        headers: [
          {
            key: "Content-Security-Policy",
            value: [
              "default-src 'self'",
              `script-src 'self' 'unsafe-inline'${process.env.NODE_ENV === "development" ? " 'unsafe-eval'" : ""}`,
              "style-src 'self' 'unsafe-inline'",
              "img-src 'self' blob: data:",
              "connect-src 'self'",
              "base-uri 'none'",
              "object-src 'none'",
              "form-action 'none'",
              "frame-ancestors 'none'",
            ].join("; "),
          },
        ],
      },
      { source: "/api/guest-album/:path*", headers: [noindex] },
    ];
  },
};

export default nextConfig;
