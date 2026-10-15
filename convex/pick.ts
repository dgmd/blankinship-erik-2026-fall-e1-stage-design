import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { internal } from "./_generated/api";
import { internalAction, internalMutation } from "./_generated/server";
import type { Id } from "./_generated/dataModel";
import type { ActionCtx } from "./_generated/server";
import { v } from "convex/values";

const MAX_TEXT = 2000;
const MODEL = "claude-sonnet-5-5";

const SYSTEM = `You are the set designer for a small toy theater.
A visitor describes the play they want to see. Stage it from the catalogs:
- one backdrop, painted behind the whole stage, that sets the scene;
- three set pieces: one for stage left, one for center stage, one for stage right. Use three different pieces.
Put the most important piece in the center. Prefer items whose description and tags fit the play's setting and mood,
and choose pieces that look right in front of the backdrop.`;

const Choice = z.object({
  backdrop: z.string(),
  left: z.string(),
  center: z.string(),
  right: z.string(),
});

export type Picked<T extends "setPieces" | "backdrops"> = { id: Id<T>; name: string; imageUrl: string };
export type Staging = { backdrop: Picked<"backdrops">; pieces: Picked<"setPieces">[] };
type Usage = { input_tokens?: number; output_tokens?: number };

// Internal so every pick goes through /pick in http.ts, which supplies the visitor's IP for the history.
export const pick = internalAction({
  args: { text: v.string(), ip: v.optional(v.string()) },
  handler: async (ctx, { text, ip }): Promise<Staging> => {
    const play = text.trim().slice(0, MAX_TEXT);
    if (!play) throw new Error("Describe a play first.");

    const started = Date.now();
    const usage: Usage = {};
    const record = (outcome: { staging?: Staging; error?: string }) =>
      ctx.runMutation(internal.pick.record, {
        text: play,
        ip,
        backdrop: outcome.staging && { id: outcome.staging.backdrop.id, name: outcome.staging.backdrop.name },
        pieces: outcome.staging?.pieces.map(({ id, name }) => ({ id, name })),
        error: outcome.error,
        model: MODEL,
        durationMs: Date.now() - started,
        inputTokens: usage.input_tokens,
        outputTokens: usage.output_tokens,
      });

    try {
      const staging = await stage(ctx, play, usage);
      await record({ staging });
      return staging;
    } catch (err) {
      await record({ error: err instanceof Error ? err.message : String(err) });
      throw err;
    }
  },
});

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
    await ctx.db.insert("plays", row);
  },
});

type Item = { id: string; name: string; description: string; tags: string[] };

function listing(items: Item[]) {
  return items
    .map((i) => `- id: ${i.id}\n  name: ${i.name}\n  description: ${i.description}\n  tags: ${i.tags.join(", ")}`)
    .join("\n");
}

async function stage(ctx: ActionCtx, play: string, usage: Usage): Promise<Staging> {
  const [pieces, backdrops] = await Promise.all([
    ctx.runQuery(internal.pieces.listForPicker, {}),
    ctx.runQuery(internal.pieces.listBackdrops, {}),
  ]);
  if (pieces.length < 3) throw new Error("The set-piece library needs at least 3 pieces.");
  if (backdrops.length < 1) throw new Error("The backdrop library is empty.");

  // Each slot is an enum of real ids, so the answer can only name items that exist.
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

  const client = new Anthropic(); // reads ANTHROPIC_API_KEY from the Convex environment
  const response = await client.messages.create({
    model: MODEL,
    max_tokens: 16000,
    // A short selection task: low effort keeps the reply fast enough to land while the curtain rises.
    output_config: { effort: "low", format: { type: "json_schema", schema } },
    system: SYSTEM,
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

  usage.input_tokens = response.usage.input_tokens;
  usage.output_tokens = response.usage.output_tokens;

  if (response.stop_reason === "refusal") {
    throw new Error("Claude declined to stage that play.");
  }
  const textBlock = response.content.find((b) => b.type === "text");
  if (!textBlock || textBlock.type !== "text") throw new Error("No selection returned.");
  const choice = Choice.parse(JSON.parse(textBlock.text));

  const siteUrl = process.env.CONVEX_SITE_URL!;
  const imageUrl = async (storageId: Id<"_storage"> | undefined, fallback: string) =>
    (storageId ? await ctx.storage.getUrl(storageId) : null) ?? fallback;

  const backdrop = backdrops.find((b) => b.id === choice.backdrop);
  if (!backdrop) throw new Error(`Unknown backdrop ${choice.backdrop}`);

  const byId = new Map(pieces.map((p) => [p.id as string, p]));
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

  return {
    backdrop: {
      id: backdrop.id,
      name: backdrop.name,
      imageUrl: await imageUrl(backdrop.imageStorageId, `${siteUrl}/backdrop-image?id=${backdrop.id}`),
    },
    pieces: picked,
  };
}
