// ============================================================================
// schema.ts: the layout of our database.
//
// A database is where the backend keeps information permanently, even after
// the computer restarts. Convex stores it in "tables". A table is like a
// spreadsheet: each ROW is one thing (one backdrop, one scene), and each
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

// A costume: which fabric is printed on the shirt and which on the pants,
// and which emoji the puppet wears as its face (a mask, like 😎; see
// faces.ts). Fabrics may be empty (no fabrics uploaded yet): the puppet then
// wears its plain default clothes. No face means the default 🙂.
const costume = v.object({
  shirt: v.optional(v.id("fabrics")),
  pants: v.optional(v.id("fabrics")),
  face: v.optional(v.string()),
});

// "export default" hands this layout to Convex.
export default defineSchema({
  // BACKDROPS: big scenes shown behind the stage, like "Miami Beach".
  // They fill the Proscenium in Framer. Claude picks one per scene.
  backdrops: defineTable({
    name: v.string(),
    description: v.string(),
    tags: v.array(v.string()),
    // How people talk in front of this backdrop, e.g. "breezy 80s beach
    // slang". Claude uses it to restyle what the visitor types. Optional:
    // backdrops added before voices existed have none, and Claude invents one.
    voice: v.optional(v.string()),
    // Where the picture is kept in Convex's file storage. Optional: until a
    // backdrop has a picture, /backdrop-image (in http.ts) draws a labeled
    // placeholder card instead.
    imageStorageId: v.optional(v.id("_storage")),
    // The picture exactly as it was uploaded. Kept for reference.
    originalStorageId: v.optional(v.id("_storage")),
  }),

  // FABRICS: patterns the two characters wear on their shirts and pants,
  // like "Leopard Print". Any upload that isn't a backdrop becomes a fabric.
  fabrics: defineTable({
    name: v.string(),
    description: v.string(),
    tags: v.array(v.string()),
    // Same idea as backdrops: until there's a picture, /fabric-image draws
    // a placeholder pattern.
    imageStorageId: v.optional(v.id("_storage")),
    originalStorageId: v.optional(v.id("_storage")),
  }),

  // SCENES: one row per scene a visitor stages (Curtain Up or Change
  // Scene). It remembers everything Claude needs to keep the scene going,
  // and doubles as the history.
  scenes: defineTable({
    description: v.string(), // what the visitor typed to describe the scene
    ip: v.optional(v.string()), // the visitor's internet address
    backdrop: v.id("backdrops"),
    voice: v.string(), // how lines are restyled in this scene
    // When the backdrop doesn't really fit the scene asked for, Claude's one-line
    // note about it (e.g. "They asked for Miami Beach but got a jungle"), so
    // the puppets can break the fourth wall about it.
    setNote: v.optional(v.string()),
    puppet: costume, // the visitor's character
    partner: costume, // Claude's character
    // The faces Claude may choose from: the Emoji Head picker's list, sent by
    // Framer with the scene. Optional: scenes from before had none.
    faces: v.optional(v.array(v.string())),
    // Everything said so far, in order. `who` is "puppet", "partner" or
    // "stage" (a stage direction, like a costume change or a new face). For
    // the puppet, `typed` keeps what the visitor actually typed, before
    // restyling.
    lines: v.array(
      v.object({
        who: v.union(v.literal("puppet"), v.literal("partner"), v.literal("stage")),
        text: v.string(),
        typed: v.optional(v.string()),
      }),
    ),
    // Tokens are the small chunks of text Claude reads and writes (roughly
    // ¾ of a word each). Anthropic charges per token; these add up every
    // Claude call made for this scene.
    inputTokens: v.number(),
    outputTokens: v.number(),
  }),
});
