import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { internal } from "./_generated/api";
import { action } from "./_generated/server";
import type { Id } from "./_generated/dataModel";
import { v } from "convex/values";

const MAX_TEXT = 2000;

const SYSTEM = `You are the set designer for a small toy theater.
A visitor describes the play they want to see. Choose the three set pieces from the catalog that best stage it:
one for stage left, one for center stage, one for stage right. Use three different pieces.
Put the most important piece in the center. Prefer pieces whose description and tags fit the play's setting and mood.`;

const Choice = z.object({
  left: z.string(),
  center: z.string(),
  right: z.string(),
});

export type PickedPiece = { id: Id<"setPieces">; name: string; imageUrl: string };

export const pick = action({
  args: { text: v.string() },
  handler: async (ctx, { text }): Promise<PickedPiece[]> => {
    const play = text.trim().slice(0, MAX_TEXT);
    if (!play) throw new Error("Describe a play first.");

    const pieces = await ctx.runQuery(internal.pieces.listForPicker, {});
    if (pieces.length < 3) throw new Error("The set-piece library needs at least 3 pieces.");

    const ids = pieces.map((p) => p.id as string);
    const catalog = pieces
      .map((p) => `- id: ${p.id}\n  name: ${p.name}\n  description: ${p.description}\n  tags: ${p.tags.join(", ")}`)
      .join("\n");

    // Each slot is an enum of real ids, so the answer can only name pieces that exist.
    const idEnum = { type: "string", enum: ids };
    const schema = {
      type: "object",
      properties: { left: idEnum, center: idEnum, right: idEnum },
      required: ["left", "center", "right"],
      additionalProperties: false,
    };

    const client = new Anthropic(); // reads ANTHROPIC_API_KEY from the Convex environment
    const response = await client.beta.messages.create({
      model: "claude-opus-5-5",
      max_tokens: 16000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      // A short selection task: low effort keeps the reply fast enough to land while the curtain rises.
      output_config: { effort: "low", format: { type: "json_schema", schema } },
      system: SYSTEM,
      messages: [
        {
          role: "user",
          content: `<catalog>\n${catalog}\n</catalog>\n\n<play>\n${play}\n</play>`,
        },
      ],
    });

    if (response.stop_reason === "refusal") {
      throw new Error("Claude declined to stage that play.");
    }
    const textBlock = response.content.find((b) => b.type === "text");
    if (!textBlock || textBlock.type !== "text") throw new Error("No selection returned.");
    const choice = Choice.parse(JSON.parse(textBlock.text));

    const siteUrl = process.env.CONVEX_SITE_URL!;
    const byId = new Map(pieces.map((p) => [p.id as string, p]));
    const result: PickedPiece[] = [];
    for (const id of [choice.left, choice.center, choice.right]) {
      const piece = byId.get(id);
      if (!piece) throw new Error(`Unknown piece ${id}`);
      const stored = piece.imageStorageId ? await ctx.storage.getUrl(piece.imageStorageId) : null;
      result.push({
        id: piece.id,
        name: piece.name,
        imageUrl: stored ?? `${siteUrl}/piece-image?id=${piece.id}`,
      });
    }
    return result;
  },
});
