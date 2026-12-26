import type { Metadata } from "next";
import { Inter } from "next/font/google";
import "./globals.css";
import { cn } from "@/lib/utils";

const fontSans = Inter({ subsets: ["latin"], variable: "--font-sans" });

export const metadata: Metadata = {
  title: "Daily Photo",
  description: "A photo a day, shared with the people you love.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body
        className={cn(
          "min-h-screen bg-background font-sans antialiased",
          fontSans.variable,
        )}
      >
        <main className="flex min-h-screen flex-col items-center justify-between gap-6 p-4 sm:p-24 lg:gap-24 lg:p-10">
          {children}
          <footer>
            <p>daily photo - Drew Radcliff © {new Date().getFullYear()}</p>
          </footer>
        </main>
      </body>
    </html>
  );
}
