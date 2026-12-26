"use client";

import { CloudUpload, Loader } from "lucide-react";

import { MAX_EDGE, MAX_JPEG_BYTES, PHOTO_ASPECT } from "@/lib/image-limits";
import { useEffect, useRef, useState } from "react";
import ReactCrop, {
  centerCrop,
  makeAspectCrop,
  type PercentCrop,
} from "react-image-crop";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "./ui/dialog";
import { Button } from "./ui/button";
import "react-image-crop/dist/ReactCrop.css";

async function cropJpeg(image: HTMLImageElement, crop: PercentCrop) {
  const { naturalWidth: width, naturalHeight: height } = image;
  const w = (width * crop.width) / 100;
  const h = (height * crop.height) / 100;
  const scale = Math.min(1, MAX_EDGE / Math.max(w, h));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(w * scale);
  canvas.height = Math.round(h * scale);
  const ctx = canvas.getContext("2d");
  if (!ctx || !canvas.width || !canvas.height) return null;

  ctx.drawImage(
    image,
    (width * crop.x) / 100,
    (height * crop.y) / 100,
    w,
    h,
    0,
    0,
    canvas.width,
    canvas.height,
  );
  for (const quality of [0.84, 0.65, 0.45]) {
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", quality),
    );
    if (blob && blob.size <= MAX_JPEG_BYTES) {
      return new File([blob], "crop.jpg", { type: "image/jpeg" });
    }
  }
  return null;
}

export default function PhotoPicker({
  upload,
  guest = false,
  onSuccess,
}: {
  upload: (file: File) => Promise<string | null>;
  guest?: boolean;
  onSuccess?: () => void;
}) {
  const [loading, setLoading] = useState(false);
  const [crop, setCrop] = useState<PercentCrop>();
  const [selectedImage, setSelectedImage] = useState<string>();
  const [error, setError] = useState("");
  const ref = useRef<HTMLInputElement>(null);
  const imageRef = useRef<HTMLImageElement>(null);

  useEffect(() => {
    if (selectedImage) return () => URL.revokeObjectURL(selectedImage);
  }, [selectedImage]);

  function handleFileChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    event.target.value = "";
    setError("");
    setCrop(undefined);
    setSelectedImage(URL.createObjectURL(file));
  }

  function handleImageLoad(event: React.SyntheticEvent<HTMLImageElement>) {
    const { naturalWidth: width, naturalHeight: height } = event.currentTarget;
    setCrop(
      centerCrop(
        makeAspectCrop({ unit: "%", width: 100 }, PHOTO_ASPECT, width, height),
        width,
        height,
      ),
    );
  }

  async function handleUpload() {
    if (!imageRef.current || !crop || loading) return;
    setLoading(true);
    setError("");
    try {
      const file = await cropJpeg(imageRef.current, crop);
      if (!file) setError("Choose a smaller crop.");
      else {
        const message = await upload(file);
        if (message) setError(message);
        else {
          setSelectedImage(undefined);
          onSuccess?.();
        }
      }
    } catch {
      setError("Upload failed. Try again.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex items-center">
      <input
        ref={ref}
        className="hidden"
        type="file"
        accept="image/*"
        onChange={handleFileChange}
      />
      {guest ? (
        <Button
          size="lg"
          className="w-full gap-2"
          disabled={loading}
          onClick={() => ref.current?.click()}
        >
          <CloudUpload size={20} /> Choose a photo
        </Button>
      ) : (
        <button
          aria-label="Upload photo"
          disabled={loading}
          onClick={() => ref.current?.click()}
        >
          <CloudUpload className="hover:text-stone-500" size={20} />
        </button>
      )}
      <Dialog
        open={!!selectedImage}
        onOpenChange={(open) => {
          if (!open && !loading) setSelectedImage(undefined);
        }}
      >
        <DialogContent
          aria-describedby={undefined}
          className="max-h-[90dvh] overflow-auto"
        >
          <DialogHeader>
            <DialogTitle>Crop photo</DialogTitle>
            <p className="text-sm text-muted-foreground">
              Adjust the photo to fit the portrait frame.
            </p>
          </DialogHeader>
          <div>
            {selectedImage && (
              <ReactCrop
                crop={crop}
                disabled={loading}
                onChange={(_, percent) => setCrop(percent)}
                aspect={PHOTO_ASPECT}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  ref={imageRef}
                  src={selectedImage}
                  alt="Selected Image"
                  className="h-auto max-h-[60vh] max-w-full"
                  onLoad={handleImageLoad}
                  onError={() =>
                    setError("Choose a valid JPEG, PNG or WebP image.")
                  }
                />
              </ReactCrop>
            )}
          </div>
          {error && <p role="alert">{error}</p>}
          <DialogFooter>
            <Button
              onClick={handleUpload}
              disabled={loading || !crop?.width || !crop.height}
            >
              {loading && <Loader size={20} className="mr-2 animate-spin" />}
              Add photo
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
