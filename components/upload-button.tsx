"use client";

import { uploadImage } from "@/app/actions";
import PhotoPicker from "./photo-picker";

export default function UploadButton() {
  return (
    <PhotoPicker
      upload={async (file) =>
        (await uploadImage(file))
          ? null
          : "Upload failed. Try a smaller image or check your access."
      }
    />
  );
}
