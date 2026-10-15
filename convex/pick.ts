// ============================================================================
// pick.ts: where Claude chooses the scenery.
//
// THE STEPS, IN ORDER:
// 1. http.ts receives the visitor's play from the Framer site and calls
//    `pick` (below) with the text and the visitor's IP address.
// 2. `pick` cleans up the text and starts a stopwatch.
// 3. `stage` (further down) loads the backdrop and set-piece libraries from
//    the database, writes them into a message for Claude, and asks Claude
//    to choose one backdrop and three pieces.
// 4. Claude's answer is checked, and each choice is turned into a name and
//    a picture address.
// 5. `pick` saves a history row (see `record`) and returns the answer,
//    which http.ts sends back to the Framer site.
//
// HOW WE TALK TO CLAUDE:
// Claude is reached through Anthropic's API (Application Programming
// Interface): a web address that programs send requests to. We use
// Anthropic's official helper library, "@anthropic-ai/sdk", so we don't
// have to build the requests by hand. Using the API needs a secret key,
// ANTHROPIC_API_KEY, which is stored in Convex's settings, never in code.
// ============================================================================

// Borrow ready-made tools.
// - Anthropic: the helper library for talking to Claude.
// - z (Zod): a tool for checking that data has the shape we expect.
// - internal: lets us call other backend functions (in pieces.ts and here).
// - internalAction / internalMutation: kinds of backend functions. An
//   ACTION may talk to the outside world (like Claude); a MUTATION writes
//   to the database. "internal" means the public can't call them directly.
// - Id, ActionCtx: labels for "a row id" and "an action's toolbox".
// - v: describes the inputs a function accepts (see schema.ts).
import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { internal } from "./_generated/api";
import { internalAction, internalMutation } from "./_generated/server";
import type { Id } from "./_generated/dataModel";
import type { ActionCtx } from "./_generated/server";
import { v } from "convex/values";

// The longest play description we'll send to Claude, in characters.
// Anything longer is cut off, which keeps each pick quick and cheap.
const MAX_TEXT = 2000;

// Which Claude model answers. Sonnet is fast and inexpensive, and choosing
// four items from a short list is an easy job for it.
const MODEL = "claude-sonnet-5-5";

// The "system prompt": standing instructions that tell Claude its role and
// the rules, before it sees the visitor's play. Plain English is all it
// needs. (The text between backticks ` can span several lines.)
const SYSTEM = `You are the set designer for a small toy theater.
A visitor describes the play they want to see. Stage it from the catalogs:
- one backdrop, painted behind the whole stage, that sets the scene;
- three set pieces: one for stage left, one for center stage, one for stage right. Use three different pieces.
Put the most important piece in the center. Prefer items whose description and tags fit the play's setting and mood,
and choose pieces that look right in front of the backdrop.`;

// The shape we expect Claude's answer to have, written with Zod: four
// text fields, each holding the id of a chosen item. We use it below to
// double-check the answer before trusting it.
const Choice = z.object({
  backdrop: z.string(),
  left: z.string(),
  center: z.string(),
  right: z.string(),
});

// Labels describing what we send back to the Framer site (they don't run;
// they help catch mistakes):
// - Picked: one chosen item: its id, name and picture address.
// - Staging: the whole answer: one backdrop and a list of three pieces.
// - Usage: how many tokens Claude read and wrote. The "?" means each field
//   may be missing (for example, if we failed before asking Claude).
export type Picked<T extends "setPieces" | "backdrops"> = { id: Id<T>; name: string; imageUrl: string };
export type Staging = { backdrop: Picked<"backdrops">; pieces: Picked<"setPieces">[] };
type Usage = { input_tokens?: number; output_tokens?: number };

// ---------------------------------------------------------------------------
// pick: the starting point, called by the /pick door in http.ts.
// It's "internal" so the only way in is through that door, which means
// every pick gets the visitor's IP address and lands in the history.
// ---------------------------------------------------------------------------
export const pick = internalAction({
  // The inputs: the play text, and the IP address (optional).
  args: { text: v.string(), ip: v.optional(v.string()) },
  // "async" means this function waits for slow things (Claude, the
  // database). "Promise<Staging>" means "eventually returns a Staging".
  handler: async (ctx, { text, ip }): Promise<Staging> => {
    // Remove spaces at both ends and cut it to MAX_TEXT characters.
    const play = text.trim().slice(0, MAX_TEXT);
    // Nothing left? Stop with a message (the visitor typed nothing).
    if (!play) throw new Error("Describe a play first.");

    // Start the stopwatch: Date.now() is the current time in milliseconds.
    const started = Date.now();
    // An empty box that `stage` fills in with token counts.
    const usage: Usage = {};

    // A small helper that saves one history row. We call it either with
    // the answer (success) or with an error message (failure).
    const record = (outcome: { staging?: Staging; error?: string }) =>
      ctx.runMutation(internal.pick.record, {
        text: play,
        ip,
        // "a && b" means: if there is an answer, take its backdrop's id
        // and name; otherwise leave this empty.
        backdrop: outcome.staging && { id: outcome.staging.backdrop.id, name: outcome.staging.backdrop.name },
        // "?." means "only if it exists". Keep just the id and name of each piece.
        pieces: outcome.staging?.pieces.map(({ id, name }) => ({ id, name })),
        error: outcome.error,
        model: MODEL,
        durationMs: Date.now() - started, // stop the stopwatch
        inputTokens: usage.input_tokens,
        outputTokens: usage.output_tokens,
      });

    // "try" means: attempt this; if anything fails, jump to "catch".
    try {
      const staging = await stage(ctx, play, usage); // ask Claude (below)
      await record({ staging }); // save the success to the history
      return staging; // hand the answer back to http.ts
    } catch (err) {
      // Something failed: save the error to the history too...
      await record({ error: err instanceof Error ? err.message : String(err) });
      // ...then pass the error on ("throw" it), so http.ts can tell the
      // Framer site the pick didn't work.
      throw err;
    }
  },
});

// ---------------------------------------------------------------------------
// record: adds one row to the "plays" history table (see schema.ts).
// The list under "args" must match the columns of that table.
// ---------------------------------------------------------------------------
export const record = internalMutation({
  args: {
    text: v.string(),
    ip: v.optional(v.string()),
    backdrop: v.optional(v.object({ id: v.id("backdrops"), name: v.string() })),
    pieces: v.optional(v.array(v.object({ id: v.id("setPieces"), name: v.string() }))),
    error: v.optional(v.string()),
    model: v.string(),
    durationMs: v.number(),
    inputTokens: v.optional(v.number()),
    outputTokens: v.optional(v.number()),
  },
  handler: async (ctx, row) => {
    // insert = add a new row to the "plays" table.
    await ctx.db.insert("plays", row);
  },
});

// ---------------------------------------------------------------------------
// listing: turns a list of items into plain text Claude can read, like:
//   - id: j572...
//     name: Lighthouse
//     description: A striped lighthouse on a rocky base.
//     tags: sea, coast, storm, night
// ---------------------------------------------------------------------------
type Item = { id: string; name: string; description: string; tags: string[] };

function listing(items: Item[]) {
  return items
    // Write each item as a few lines. "\n" means "new line".
    .map((i) => `- id: ${i.id}\n  name: ${i.name}\n  description: ${i.description}\n  tags: ${i.tags.join(", ")}`)
    // Join all the items together, one after another.
    .join("\n");
}

// ---------------------------------------------------------------------------
// stage: does the real work of asking Claude. Returns the backdrop and
// three pieces, each with a name and a picture address.
// ---------------------------------------------------------------------------
async function stage(ctx: ActionCtx, play: string, usage: Usage): Promise<Staging> {
  // Load both libraries from the database at the same time
  // (Promise.all waits for both to finish).
  const [pieces, backdrops] = await Promise.all([
    ctx.runQuery(internal.pieces.listForPicker, {}),
    ctx.runQuery(internal.pieces.listBackdrops, {}),
  ]);
  // We need at least 3 pieces and 1 backdrop to stage anything.
  if (pieces.length < 3) throw new Error("The set-piece library needs at least 3 pieces.");
  if (backdrops.length < 1) throw new Error("The backdrop library is empty.");

  // THE JSON SCHEMA: a description of the exact answer we require, sent to
  // Claude along with the message. The API makes Claude's reply follow it.
  // - "type: object" with four "properties": the answer is a bundle of four
  //   named fields: backdrop, left, center, right.
  // - "enum" is a list of the only allowed values. Each field must be the
  //   id of an item that really exists in our database, so Claude can't
  //   invent a piece we don't have a picture for.
  // - "required" means all four must be present; "additionalProperties:
  //   false" means nothing else is allowed.
  // It's built fresh on every pick, so newly added items are included.
  const pieceEnum = { type: "string", enum: pieces.map((p) => p.id as string) };
  const schema = {
    type: "object",
    properties: {
      backdrop: { type: "string", enum: backdrops.map((b) => b.id as string) },
      left: pieceEnum,
      center: pieceEnum,
      right: pieceEnum,
    },
    required: ["backdrop", "left", "center", "right"],
    additionalProperties: false,
  };

  // Make a client: the object that sends our requests to Claude. It finds
  // the secret ANTHROPIC_API_KEY in Convex's settings by itself.
  const client = new Anthropic();

  // Send the request and wait for Claude's reply.
  const response = await client.messages.create({
    model: MODEL,
    // The most tokens Claude may write. The answer is tiny; this is just a
    // safety limit.
    max_tokens: 16000,
    // effort "low": answer quickly without deep thinking, which is all a
    // simple choice needs and keeps the curtain wait short.
    // format: require the reply to follow the JSON schema above.
    output_config: { effort: "low", format: { type: "json_schema", schema } },
    // The standing instructions (see SYSTEM above).
    system: SYSTEM,
    // The message itself: both catalogs, then the play. The <tags> mark
    // where each section starts and ends, so Claude can tell them apart.
    messages: [
      {
        role: "user",
        content:
          `<backdrops>\n${listing(backdrops)}\n</backdrops>\n\n` +
          `<set_pieces>\n${listing(pieces)}\n</set_pieces>\n\n` +
          `<play>\n${play}\n</play>`,
      },
    ],
  });

  // Note how many tokens were used, for the history (and the bill).
  usage.input_tokens = response.usage.input_tokens;
  usage.output_tokens = response.usage.output_tokens;

  // Claude may decline a request it considers harmful. If so, stop here.
  if (response.stop_reason === "refusal") {
    throw new Error("Claude declined to stage that play.");
  }

  // Claude's reply arrives as a list of "content blocks". Find the text one.
  const textBlock = response.content.find((b) => b.type === "text");
  if (!textBlock || textBlock.type !== "text") throw new Error("No selection returned.");

  // The text is JSON, like {"backdrop":"jd7...","left":"j57...",...}.
  // JSON.parse turns it into data; Choice.parse double-checks its shape.
  const choice = Choice.parse(JSON.parse(textBlock.text));

  // Our backend's own web address (Convex provides it automatically).
  // The "!" tells the type checker "trust me, this is always set".
  const siteUrl = process.env.CONVEX_SITE_URL!;

  // A helper that finds the picture address for an item:
  // - if a real picture was uploaded, ask Convex's file storage for its
  //   address;
  // - otherwise (the "??" part) use the placeholder door in http.ts.
  const imageUrl = async (storageId: Id<"_storage"> | undefined, fallback: string) =>
    (storageId ? await ctx.storage.getUrl(storageId) : null) ?? fallback;

  // Find the chosen backdrop in the library.
  const backdrop = backdrops.find((b) => b.id === choice.backdrop);
  if (!backdrop) throw new Error(`Unknown backdrop ${choice.backdrop}`);

  // A Map is a lookup table: give it an id, get the piece back quickly.
  const byId = new Map(pieces.map((p) => [p.id as string, p]));

  // Look up the three chosen pieces, in order left, center, right, and
  // collect each one's id, name and picture address into a list.
  const picked: Picked<"setPieces">[] = [];
  for (const id of [choice.left, choice.center, choice.right]) {
    const piece = byId.get(id);
    if (!piece) throw new Error(`Unknown piece ${id}`);
    picked.push({
      id: piece.id,
      name: piece.name,
      imageUrl: await imageUrl(piece.imageStorageId, `${siteUrl}/piece-image?id=${piece.id}`),
    });
  }

  // The finished answer, in the shape the Framer site expects.
  return {
    backdrop: {
      id: backdrop.id,
      name: backdrop.name,
      imageUrl: await imageUrl(backdrop.imageStorageId, `${siteUrl}/backdrop-image?id=${backdrop.id}`),
    },
    pieces: picked,
  };
}
