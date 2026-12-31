import { familyService, photoService } from "@/lib/server";

export async function HEAD(request: Request) {
  return familyService.check(request);
}

export async function GET(request: Request) {
  return photoService.familyAlbum(request);
}

export async function POST(request: Request) {
  return familyService.upload(request);
}
