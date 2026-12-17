import "server-only";
import sharp from "sharp";
import { MAX_EDGE, MAX_JPEG_BYTES } from "./image-limits";

export async function validatedJpeg(file: File): Promise<Buffer | null> {
  if (
    !(file instanceof File) ||
    file.type !== "image/jpeg" ||
    !file.size ||
    file.size > MAX_JPEG_BYTES
  )
    return null;

  try {
    const bytes = Buffer.from(await file.arrayBuffer());
    if (bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff)
      return null;

    // Decode and re-encode, dropping metadata and any trailing non-image data.
    const image = sharp(bytes, {
      limitInputPixels: MAX_EDGE ** 2,
      failOn: "warning",
    });
    const { format, width, height } = await image.metadata();
    if (format !== "jpeg" || width > MAX_EDGE || height > MAX_EDGE) return null;
    const jpeg = await image.autoOrient().jpeg({ quality: 85 }).toBuffer();
    return jpeg.length <= MAX_JPEG_BYTES ? jpeg : null;
  } catch {
    return null;
  }
}
