import { photoService } from "@/lib/server";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  return photoService.adminImage((await params).id);
}
