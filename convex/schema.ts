import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export default defineSchema({
  // The set-piece library Claude picks from. Backstage will add and edit these.
  setPieces: defineTable({
    name: v.string(),
    description: v.string(),
    tags: v.array(v.string()),
    // Uploaded artwork. Until a piece has one, /piece-image serves a labeled placeholder.
    imageStorageId: v.optional(v.id("_storage")),
  }),
});
