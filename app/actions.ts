"use server";

import { revalidatePath } from "next/cache";
import { photoService } from "@/lib/server";

async function mutate(operation: () => Promise<boolean>) {
  try {
    if (!(await operation())) return false;
  } catch {
    // Do not pass storage or database errors to the client or framework logs.
    return false;
  }
  revalidatePath("/");
  return true;
}

export async function uploadImage(file: File) {
  return mutate(() => photoService.upload(file));
}

export async function deleteImage(id: string) {
  return mutate(() => photoService.remove(id));
}

export async function setActive(id: string) {
  return mutate(() => photoService.activate(id));
}
