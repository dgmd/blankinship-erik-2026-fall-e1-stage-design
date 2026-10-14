import { httpRouter } from "convex/server";
import { api, internal } from "./_generated/api";
import { httpAction } from "./_generated/server";
import type { Id } from "./_generated/dataModel";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

const http = httpRouter();

// The Framer stage posts { text } here and gets back three pieces: [left, center, right].
http.route({
  path: "/pick",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    try {
      const { text } = (await request.json()) as { text?: unknown };
      if (typeof text !== "string") throw new Error("Expected { text: string }.");
      const pieces = await ctx.runAction(api.pick.pick, { text });
      return Response.json({ pieces }, { headers: CORS });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return Response.json({ error: message }, { status: 400, headers: CORS });
    }
  }),
});

http.route({
  path: "/pick",
  method: "OPTIONS",
  handler: httpAction(async () => new Response(null, { headers: CORS })),
});

const PALETTE = ["#8c5a3c", "#3c6e8c", "#6e8c3c", "#8c3c6e", "#5a3c8c", "#8c7a3c"];

function escapeXml(s: string) {
  return s.replace(/[<>&"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

// Labeled placeholder art for pieces that have no uploaded image yet.
http.route({
  path: "/piece-image",
  method: "GET",
  handler: httpAction(async (ctx, request) => {
    const id = new URL(request.url).searchParams.get("id");
    const piece = id
      ? await ctx.runQuery(internal.pieces.get, { id: id as Id<"setPieces"> }).catch(() => null)
      : null;
    if (!piece) return new Response("Not found", { status: 404, headers: CORS });
    const hash = [...piece.name].reduce((h, c) => h + c.charCodeAt(0), 0);
    const fill = PALETTE[hash % PALETTE.length];
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="180" height="220" viewBox="0 0 180 220">
<rect x="4" y="4" width="172" height="212" rx="10" fill="${fill}" stroke="#d4a73a" stroke-width="3"/>
<text x="90" y="116" text-anchor="middle" font-family="Georgia, serif" font-size="18" fill="#f0ebdf">${escapeXml(piece.name)}</text>
</svg>`;
    return new Response(svg, {
      headers: { ...CORS, "Content-Type": "image/svg+xml", "Cache-Control": "public, max-age=300" },
    });
  }),
});

export default http;
