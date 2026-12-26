import { guestService } from "@/lib/server";

export async function HEAD(request: Request) {
  return guestService.check(request);
}

export async function POST(request: Request) {
  return guestService.upload(request);
}
