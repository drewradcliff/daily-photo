"use server";

import { guestService } from "@/lib/server";

export async function getUploadLink() {
  try {
    return await guestService.currentLink();
  } catch {
    return null;
  }
}

export async function generateUploadLink() {
  try {
    return await guestService.generateLink();
  } catch {
    return null;
  }
}

export async function revokeUploadLink() {
  try {
    return await guestService.revokeLink();
  } catch {
    return false;
  }
}
