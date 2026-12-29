import { ClerkProvider } from "@clerk/nextjs";

// Guest upload pages never load Clerk or its session/client scripts.
export default function AdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return <ClerkProvider>{children}</ClerkProvider>;
}
