import "server-only";
import { auth } from "@clerk/nextjs/server";
import { db } from "@/db";
import { familyLinks } from "@/db/schema";
import { privateBlob } from "./blob";
import { createPhotos } from "./photos";
import { createGuestUploads } from "./guest-uploads";

const admins = new Set(
  process.env.CLERK_ADMIN_USER_IDS?.split(",")
    .map((id) => id.trim())
    .filter(Boolean),
);

async function sessionUser() {
  const session = await auth({ acceptsToken: "session_token" });
  return session.isAuthenticated ? session.userId : null;
}

export const photoService = createPhotos(db, privateBlob, sessionUser, admins);
export const guestService = createGuestUploads(
  db,
  privateBlob,
  sessionUser,
  admins,
);
export const familyService = createGuestUploads(
  db,
  privateBlob,
  sessionUser,
  admins,
  familyLinks,
);
