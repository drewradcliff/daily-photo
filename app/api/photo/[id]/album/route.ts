import { photoService } from "@/lib/server";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  return photoService.deviceAlbum(request, (await params).id);
}
