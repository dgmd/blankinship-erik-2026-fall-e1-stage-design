// ============================================================================
// backstage.ts: turns an uploaded picture into a new backdrop or fabric.
//
// THE STEPS, IN ORDER (started by the /backstage/add door in http.ts):
// 1. Load the uploaded file from Convex's file storage.
// 2. Show Claude a small copy and ask whether it's a BACKDROP (a whole place
//    to set a scene in) or just a FABRIC. Every upload becomes a fabric (it
//    gets printed on the puppets' shirts and pants); backdrops are ALSO
//    added to the backdrop library. Claude also gives a name, a short
//    description and some tags, and for a backdrop, a VOICE: how people
//    talk there. (Claude reads these words later, when staging a scene.)
// 3. Save a resized copy (no bigger than the stage needs) and add the new
//    row to the library. The original upload is kept too, for reference.
//
// The picture isn't redrawn or cut out: Framer shows backdrops as they are,
// and masks fabrics to the shape of a shirt or pants.
//
// Uploads over 2 MB are refused and deleted. (The picker in Framer refuses
// them first, with a friendly message; this is the safety net.)
//
// "use node" (below) asks Convex to run this file in Node.js, a fuller
// JavaScript environment that the image library needs.
// ============================================================================
"use node";

// Borrow ready-made tools.
// - Anthropic: the helper library for talking to Claude (see scenes.ts).
// - Jimp: an image library that reads, resizes and writes PNG and JPEG files.
// - z (Zod): checks that Claude's answer has the shape we expect.
// - internal: lets us call other backend functions.
// - internalAction: a backend function that may do slow outside work.
// - v: describes the inputs a function accepts.
import Anthropic from "@anthropic-ai/sdk";
import { Jimp } from "jimp";
import { z } from "zod";
import { internal } from "./_generated/api";
import { internalAction } from "./_generated/server";
import type { ActionCtx } from "./_generated/server";
import type { Id } from "./_generated/dataModel";
import { v } from "convex/values";

// Which Claude model catalogs uploads (same one that runs the scenes).
const MODEL = "claude-sonnet-5-5";

// The largest upload we accept: 2 MB (2 × 1024 × 1024 bytes).
const MAX_UPLOAD_BYTES = 2 * 1024 * 1024;

// The longest side, in pixels, of the copy we keep for the stage.
// Backdrops fill the whole stage; a fabric only covers a shirt.
const MAX_SIDE = { backdrop: 1600, fabric: 800 };

// ---------------------------------------------------------------------------
// processUpload: the starting point, scheduled by http.ts after an upload.
// ---------------------------------------------------------------------------
export const processUpload = internalAction({
  args: { storageId: v.id("_storage") },
  handler: async (ctx, { storageId }) => {
    // "try ... catch": if any step fails, jump to "catch", which deletes
    // the upload so failed ones don't pile up. Successful ones are kept.
    try {
      const image = await load(ctx, storageId); // 1.
      const { kind, voice, ...meta } = await describe(await preview(image)); // 2.
      const imageStorageId = await storeResized(ctx, image, kind); // 3.
      await ctx.runMutation(internal.library.add, {
        kind,
        ...meta,
        voice: kind === "backdrop" ? voice : undefined,
        imageStorageId,
        originalStorageId: storageId,
      });
      console.log(`[backstage] added ${kind} "${meta.name}"`);
    } catch (err) {
      // Write the problem to the Convex logs (Dashboard → Logs) and stop.
      console.error("[backstage] upload failed:", err);
      await ctx.storage.delete(storageId);
    }
  },
});

// ---------------------------------------------------------------------------
// PICTURE HELPERS
// ---------------------------------------------------------------------------

type Image = Awaited<ReturnType<typeof Jimp.read>>;

// Loads a stored file and decodes it into an image.
async function load(ctx: ActionCtx, storageId: Id<"_storage">): Promise<Image> {
  const blob = await ctx.storage.get(storageId);
  if (!blob) throw new Error("Upload not found.");
  if (blob.size > MAX_UPLOAD_BYTES) throw new Error(`Upload too big: ${blob.size} bytes (limit 2 MB).`);
  return Jimp.read(Buffer.from(await blob.arrayBuffer()));
}

// Shrinks a copy so its longest side is at most `max` pixels (small
// pictures are left as they are; we never enlarge).
function fit(image: Image, max: number): Image {
  const copy = image.clone();
  if (Math.max(copy.bitmap.width, copy.bitmap.height) > max) copy.scaleToFit({ w: max, h: max });
  return copy;
}

// A small PNG for Claude to look at.
async function preview(image: Image): Promise<Buffer> {
  return fit(image, 512).getBuffer("image/png");
}

// Saves the copy the stage will show. Pictures with see-through parts stay
// PNG (so a fabric with holes shows the shirt underneath); others become
// JPEG, which is much smaller for photos.
async function storeResized(ctx: ActionCtx, image: Image, kind: "backdrop" | "fabric"): Promise<Id<"_storage">> {
  const copy = fit(image, MAX_SIDE[kind]);
  const [bytes, type] = copy.hasAlpha()
    ? [await copy.getBuffer("image/png"), "image/png"]
    : [await copy.getBuffer("image/jpeg", { quality: 85 }), "image/jpeg"];
  return ctx.storage.store(new Blob([new Uint8Array(bytes)], { type }));
}

// ---------------------------------------------------------------------------
// ASKING CLAUDE WHAT IT IS, AND FOR A NAME, DESCRIPTION, TAGS AND VOICE
// ---------------------------------------------------------------------------

// The shape of Claude's answer, used both to instruct Claude (as a JSON
// schema) and to double-check what comes back.
const Meta = z.object({
  kind: z.enum(["backdrop", "fabric"]),
  name: z.string(),
  description: z.string(),
  tags: z.array(z.string()),
  voice: z.string(),
});

async function describe(png: Buffer) {
  const client = new Anthropic(); // reads ANTHROPIC_API_KEY from Convex's settings
  const response = await client.messages.create({
    model: MODEL,
    max_tokens: 2000,
    output_config: {
      effort: "low",
      format: {
        type: "json_schema",
        schema: {
          type: "object",
          properties: {
            kind: { type: "string", enum: ["backdrop", "fabric"] },
            name: { type: "string" },
            description: { type: "string" },
            tags: { type: "array", items: { type: "string" } },
            voice: { type: "string" },
          },
          required: ["kind", "name", "description", "tags", "voice"],
          additionalProperties: false,
        },
      },
    },
    system: `You catalog uploads for a goofy little puppet theater. Another assistant will later read your entries,
without seeing the pictures, to stage scenes. So describe what the picture shows plainly.
- kind: "backdrop" if it shows a whole place a scene could happen in (a beach, a spaceship bridge, a kitchen,
  a jungle). Anything else is a "fabric" (flowers, an animal, a pattern, an object): describe it as a print for
  the puppets' clothes (a photo of a cat becomes "cat print"). Every upload, backdrops included, is ALSO
  available as a fabric, so when in doubt choose "fabric".
- name: 1 to 3 words, Title Case, e.g. "Miami Beach" or "Cat Print".
- description: one short sentence about what it looks like.
- tags: 3 to 6 lowercase words for settings, moods and stories it suits.
- voice: for a backdrop, one sentence on how people talk in this place, with a sense of humor: rhythm, vocabulary and
  attitude, e.g. "Breezy 80s Miami beach slang: laid-back, sun-drunk and a little flashy." No catchphrases or sound
  effects (no animal noises). For a fabric, an empty string.`,
    messages: [
      {
        role: "user",
        content: [
          { type: "image", source: { type: "base64", media_type: "image/png", data: png.toString("base64") } },
          { type: "text", text: "Catalog this picture." },
        ],
      },
    ],
  });
  if (response.stop_reason === "refusal") throw new Error("Claude declined to describe the picture.");
  const text = response.content.find((b) => b.type === "text");
  if (!text || text.type !== "text") throw new Error("No description returned.");
  return Meta.parse(JSON.parse(text.text));
}
