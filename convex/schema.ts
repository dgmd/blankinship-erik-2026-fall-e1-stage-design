// ============================================================================
// schema.ts: the layout of our database.
//
// A database is where the backend keeps information permanently, even after
// the computer restarts. Convex stores it in "tables". A table is like a
// spreadsheet: each ROW is one thing (one set piece, one play), and each
// row has the same named COLUMNS (name, description, ...).
//
// This file lists every table and the columns each row must have. Convex
// checks every new row against it and refuses rows that don't match, which
// stops mistakes from sneaking into the data.
//
// Every row also gets two columns automatically, which you don't see here:
// - _id: a unique id, like "j572qe0d8art5xxvz93nvs3f5h8g925c"
// - _creationTime: the date and time the row was added
// ============================================================================

// "import" borrows ready-made tools from the Convex library.
// - defineSchema / defineTable describe the database layout.
// - v ("validator") describes what kind of value each column holds:
//   v.string() is text, v.number() is a number, v.array(...) is a list,
//   v.object({...}) is a small bundle of named values, v.id("table") is the
//   id of a row in that table, and v.optional(...) means "may be left empty".
import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

// "export default" hands this layout to Convex.
export default defineSchema({
  // SET PIECES: the props Claude can put on stage, like "Lighthouse".
  // Backstage (coming later) will let you add and edit these.
  setPieces: defineTable({
    name: v.string(), // e.g. "Lighthouse"
    description: v.string(), // e.g. "A striped lighthouse on a rocky base."
    tags: v.array(v.string()), // keywords that help Claude choose, e.g. ["sea", "storm"]
    // Where the uploaded picture is kept in Convex's file storage. Optional:
    // until a piece has a picture, /piece-image (in http.ts) draws a
    // labeled placeholder card instead.
    imageStorageId: v.optional(v.id("_storage")),
    // The picture exactly as it was uploaded, before pixelating. Kept for
    // reference only; the stage never shows it. Optional: the starter
    // pieces have none.
    originalStorageId: v.optional(v.id("_storage")),
  }),

  // BACKDROPS: big painted scenes shown behind the set, like "Stormy Sea".
  // They fill the Proscenium in Framer. Claude picks one per play.
  backdrops: defineTable({
    name: v.string(),
    description: v.string(),
    tags: v.array(v.string()),
    // Same idea as above: until there's an uploaded picture,
    // /backdrop-image draws a labeled placeholder.
    imageStorageId: v.optional(v.id("_storage")),
    originalStorageId: v.optional(v.id("_storage")), // as uploaded (see setPieces)
  }),

  // PLAYS: the history. One row is added every time a visitor clicks Raise:
  // what they typed and what Claude chose (or why it failed).
  plays: defineTable({
    text: v.string(), // what the visitor typed
    // The visitor's IP address: a number that identifies their internet
    // connection, like a return address on an envelope.
    ip: v.optional(v.string()),
    // The chosen backdrop. We save its name as well as its id, so the
    // history still reads well if the backdrop is later renamed or deleted.
    backdrop: v.optional(v.object({ id: v.id("backdrops"), name: v.string() })),
    // The three chosen pieces, in order: left, center, right.
    pieces: v.optional(v.array(v.object({ id: v.id("setPieces"), name: v.string() }))),
    error: v.optional(v.string()), // if the pick failed: what went wrong
    model: v.string(), // which Claude model answered, e.g. "claude-sonnet-5-5"
    durationMs: v.number(), // how long the pick took, in milliseconds (1000 = 1 second)
    // Tokens are the small chunks of text Claude reads and writes (roughly
    // ¾ of a word each). Anthropic charges per token, so these tell us
    // what each pick cost.
    inputTokens: v.optional(v.number()), // tokens Claude read
    outputTokens: v.optional(v.number()), // tokens Claude wrote
  }),
});
