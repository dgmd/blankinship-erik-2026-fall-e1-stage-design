import { httpRouter } from "convex/server";
import { internal } from "./_generated/api";
import { httpAction } from "./_generated/server";
import type { Id } from "./_generated/dataModel";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

const http = httpRouter();

// The Framer stage posts { text } here and gets back { backdrop, pieces: [left, center, right] }.
http.route({
  path: "/pick",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    try {
      const { text } = (await request.json()) as { text?: unknown };
      if (typeof text !== "string") throw new Error("Expected { text: string }.");
      // The first address in x-forwarded-for is the visitor; later ones are proxies.
      const ip = request.headers.get("x-forwarded-for")?.split(",")[0].trim() || undefined;
      const staging = await ctx.runAction(internal.pick.pick, { text, ip });
      return Response.json(staging, { headers: CORS });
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

function placeholderSvg(name: string, width: number, height: number, fontSize: number) {
  const hash = [...name].reduce((h, c) => h + c.charCodeAt(0), 0);
  const fill = PALETTE[hash % PALETTE.length];
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
<rect x="4" y="4" width="${width - 8}" height="${height - 8}" rx="10" fill="${fill}" stroke="#d4a73a" stroke-width="3"/>
<text x="${width / 2}" y="${height / 2 + fontSize / 3}" text-anchor="middle" font-family="Georgia, serif" font-size="${fontSize}" fill="#f0ebdf">${escapeXml(name)}</text>
</svg>`;
}

function svgResponse(svg: string) {
  return new Response(svg, {
    headers: { ...CORS, "Content-Type": "image/svg+xml", "Cache-Control": "public, max-age=300" },
  });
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
    return svgResponse(placeholderSvg(piece.name, 180, 220, 18));
  }),
});

// Labeled placeholder art for backdrops that have no uploaded image yet.
http.route({
  path: "/backdrop-image",
  method: "GET",
  handler: httpAction(async (ctx, request) => {
    const id = new URL(request.url).searchParams.get("id");
    const backdrop = id
      ? await ctx.runQuery(internal.pieces.getBackdrop, { id: id as Id<"backdrops"> }).catch(() => null)
      : null;
    if (!backdrop) return new Response("Not found", { status: 404, headers: CORS });
    return svgResponse(placeholderSvg(backdrop.name, 1600, 900, 64));
  }),
});

export default http;
