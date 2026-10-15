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

  // Painted backdrops shown behind the set, filling the Proscenium. Claude picks one per play.
  backdrops: defineTable({
    name: v.string(),
    description: v.string(),
    tags: v.array(v.string()),
    // Uploaded artwork. Until a backdrop has one, /backdrop-image serves a labeled placeholder.
    imageStorageId: v.optional(v.id("_storage")),
  }),

  // One row per Raise: what the visitor asked for and what Claude chose (or why it failed).
  plays: defineTable({
    text: v.string(),
    // The visitor's IP address, as reported by the request's x-forwarded-for header.
    ip: v.optional(v.string()),
    backdrop: v.optional(v.object({ id: v.id("backdrops"), name: v.string() })),
    // [left, center, right]. Names are copied in so history still reads if a piece is later renamed or deleted.
    pieces: v.optional(v.array(v.object({ id: v.id("setPieces"), name: v.string() }))),
    error: v.optional(v.string()),
    model: v.string(),
    durationMs: v.number(),
    inputTokens: v.optional(v.number()),
    outputTokens: v.optional(v.number()),
  }),
});
