import "server-only";
import { auth } from "@clerk/nextjs/server";
import { db } from "@/db";
import { privateBlob } from "./blob";
import { createPhotos } from "./photos";

const admins = new Set(
  process.env.CLERK_ADMIN_USER_IDS?.split(",")
    .map((id) => id.trim())
    .filter(Boolean),
);

export const photoService = createPhotos(
  db,
  privateBlob,
  async () => {
    const session = await auth({ acceptsToken: "session_token" });
    return session.isAuthenticated ? session.userId : null;
  },
  admins,
);
