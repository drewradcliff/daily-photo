"use server";

import { familyService, guestService } from "@/lib/server";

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

export async function getFamilyLink() {
  try {
    return await familyService.currentLink();
  } catch {
    return null;
  }
}

export async function generateFamilyLink() {
  try {
    return await familyService.generateLink();
  } catch {
    return null;
  }
}

export async function revokeFamilyLink() {
  try {
    return await familyService.revokeLink();
  } catch {
    return false;
  }
}
