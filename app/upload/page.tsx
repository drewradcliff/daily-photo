import type { Metadata } from "next";
import GuestUpload from "@/components/guest-upload";

export const metadata: Metadata = {
  title: "Share a photo · Daily Photo",
  robots: { index: false, follow: false },
};

export default function UploadPage() {
  return <GuestUpload />;
}
