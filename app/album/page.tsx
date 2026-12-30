import type { Metadata } from "next";
import FamilyAlbum from "@/components/family-album";

export const metadata: Metadata = {
  title: "Family album · Daily Photo",
  robots: { index: false, follow: false },
};

export default function AlbumPage() {
  return <FamilyAlbum />;
}
