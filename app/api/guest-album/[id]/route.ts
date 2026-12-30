import { photoService } from "@/lib/server";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  return photoService.familyPhoto(request, (await params).id);
}
