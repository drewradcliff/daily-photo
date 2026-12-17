/** @type {import('next').NextConfig} */
const nextConfig = {
  // Keep Clerk rewrites on the original host when bound to a loopback IP.
  skipProxyUrlNormalize: true,
  images: {
    remotePatterns: [
      {
        protocol: "https",
        hostname: "utfs.io",
      },
      {
        protocol: "https",
        hostname: "*.ufs.sh",
        pathname: "/f/*",
      },
    ],
  },
};

export default nextConfig;
