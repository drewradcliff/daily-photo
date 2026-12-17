import { sql } from "drizzle-orm";
import {
  boolean,
  index,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

// Schema history only. No application reads or writes to this legacy table.
export const images = pgTable("images", {
  id: serial("id").primaryKey(),
  userId: text("user_id").notNull(),
  isActive: boolean("is_active").default(false),
  url: text("url").notNull(),
  key: text("key").notNull(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const photos = pgTable(
  "private_photos",
  {
    id: uuid("id").primaryKey(),
    ownerId: text("owner_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    activatedAt: timestamp("activated_at", { withTimezone: true }),
  },
  (table) => [
    index("private_photos_order").on(table.ownerId, table.createdAt, table.id),
    uniqueIndex("private_photos_one_anchor")
      .on(table.ownerId)
      .where(sql`${table.activatedAt} is not null`),
  ],
);

export const devices = pgTable("photo_devices", {
  id: uuid("id").primaryKey().defaultRandom(),
  ownerId: text("owner_id").notNull(),
  tokenHash: text("token_hash").notNull().unique(),
  scope: text("scope").notNull(),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
});
