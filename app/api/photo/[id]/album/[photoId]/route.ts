import { photoService } from "@/lib/server";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string; photoId: string }> },
) {
  const { id, photoId } = await params;
  return photoService.deviceAlbumPhoto(request, id, photoId);
}
