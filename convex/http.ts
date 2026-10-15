// ============================================================================
// http.ts: the backend's "doors" on the web.
//
// The Framer site and the visitor's browser talk to the backend by visiting
// web addresses, just like loading a page. Each address below is a door
// (a "route") with a job:
//
//   POST /pick            the Framer site sends the play; we answer with
//                         Claude's chosen backdrop and pieces
//   OPTIONS /pick         a permission check browsers do before the POST
//   GET /piece-image      draws a placeholder picture for a set piece
//   GET /backdrop-image   draws a placeholder picture for a backdrop
//   POST /backstage/upload-url  gives the backstage Image Picker a one-time
//                         address to upload a picture to
//   POST /backstage/add   the backstage form (sent by Framer) says "add this
//                         uploaded picture to the library"; Claude decides
//                         whether it's a set piece or a backdrop
//
// The full addresses start with https://YOUR-DEPLOYMENT.convex.site
//
// "GET" and "POST" are kinds of web requests: GET means "please give me
// something" (like loading an image); POST means "here is some data for
// you" (like submitting a form).
// ============================================================================

// Borrow ready-made tools.
// - httpRouter: keeps the list of doors.
// - internal: lets this file call backend functions that the public can't
//   call directly (like the picker in pick.ts).
// - httpAction: wraps a function so it can answer a web request.
// - Id: a label meaning "the id of a row in this table".
import { httpRouter } from "convex/server";
import { internal } from "./_generated/api";
import { httpAction } from "./_generated/server";
import type { Id } from "./_generated/dataModel";

// CORS ("Cross-Origin Resource Sharing") headers.
// Browsers protect people by blocking a web page on one site (the Framer
// site) from reading answers from another site (our backend) unless that
// other site says it's OK. These lines are us saying it's OK:
// - any site may ask ("*" means "anyone"),
// - using GET, POST or OPTIONS,
// - and it may send a Content-Type header (needed to send JSON).
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

// Start an empty list of doors. Each http.route(...) below adds one.
const http = httpRouter();

// DOOR: POST /pick
// The Framer site sends { "text": "A storm at sea..." } here and gets back
// { "backdrop": {...}, "pieces": [left, center, right] }.
http.route({
  path: "/pick",
  method: "POST",
  // "async" means this function may wait for slow things (like Claude);
  // "await" is where it waits. `request` is everything the browser sent.
  handler: httpAction(async (ctx, request) => {
    // "try" means: attempt these steps; if anything fails, jump to
    // "catch" below and send back a polite error instead of crashing.
    try {
      // Read the JSON the browser sent and pull out its "text" field.
      const { text } = (await request.json()) as { text?: unknown };
      // Make sure "text" really is text. If not, stop with an error.
      if (typeof text !== "string") throw new Error("Expected { text: string }.");

      // Find the visitor's IP address. Requests pass through a few
      // computers on the way here; each one adds an address to the
      // x-forwarded-for header, separated by commas. The first one is the
      // visitor. "|| undefined" means "if there isn't one, leave it empty".
      const ip = request.headers.get("x-forwarded-for")?.split(",")[0].trim() || undefined;

      // Hand the work to the picker in pick.ts and wait for its answer.
      const staging = await ctx.runAction(internal.pick.pick, { text, ip });

      // Send the answer back to the browser as JSON.
      return Response.json(staging, { headers: CORS });
    } catch (err) {
      // Something failed. Turn the problem into a short message and send
      // it back with status 400, the web's code for "that didn't work".
      const message = err instanceof Error ? err.message : String(err);
      return Response.json({ error: message }, { status: 400, headers: CORS });
    }
  }),
});

// DOOR: OPTIONS /pick
// Before a browser POSTs JSON to another site, it first knocks with an
// OPTIONS request to ask "am I allowed?". We answer with the CORS headers,
// which say yes. (null means the answer has no content, only headers.)
http.route({
  path: "/pick",
  method: "OPTIONS",
  handler: httpAction(async () => new Response(null, { headers: CORS })),
});

// ---------------------------------------------------------------------------
// PLACEHOLDER PICTURES
// Until real artwork is uploaded, we draw simple cards: a colored rounded
// rectangle with the item's name written in the middle. They're drawn as
// SVG, a picture format written as text (shapes and coordinates), which
// makes it easy to create in code.
// ---------------------------------------------------------------------------

// The colors a placeholder card can be (written as hex color codes).
const PALETTE = ["#8c5a3c", "#3c6e8c", "#6e8c3c", "#8c3c6e", "#5a3c8c", "#8c7a3c"];

// Some characters, like < and &, have special meaning inside SVG. If a name
// contained them, the picture would break. This swaps each one for a safe
// code that means the same character.
function escapeXml(s: string) {
  return s.replace(/[<>&"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

// Builds the SVG text for one card.
// - name: the label to write on it
// - width, height: the card's size in pixels
// - fontSize: how big the label is
function placeholderSvg(name: string, width: number, height: number, fontSize: number) {
  // Pick a color from the name, so the same name always gets the same
  // color: add up the code numbers of its letters, then use the remainder
  // after dividing by the number of colors (that's what % does).
  const hash = [...name].reduce((h, c) => h + c.charCodeAt(0), 0);
  const fill = PALETTE[hash % PALETTE.length];
  // The text between the backticks (`) is the SVG itself. ${...} inserts a
  // value into the text. <rect> is the card; <text> is the label.
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
<rect x="4" y="4" width="${width - 8}" height="${height - 8}" rx="10" fill="${fill}" stroke="#d4a73a" stroke-width="3"/>
<text x="${width / 2}" y="${height / 2 + fontSize / 3}" text-anchor="middle" font-family="Georgia, serif" font-size="${fontSize}" fill="#f0ebdf">${escapeXml(name)}</text>
</svg>`;
}

// Wraps SVG text in a web response the browser will show as an image.
// - Content-Type tells the browser "this is an SVG picture".
// - Cache-Control lets the browser reuse it for 300 seconds (5 minutes)
//   instead of asking again every time.
function svgResponse(svg: string) {
  return new Response(svg, {
    headers: { ...CORS, "Content-Type": "image/svg+xml", "Cache-Control": "public, max-age=300" },
  });
}

// DOOR: GET /piece-image?id=...
// The part after "?" is a query: extra details in the address. Here it's
// the id of the set piece to draw.
http.route({
  path: "/piece-image",
  method: "GET",
  handler: httpAction(async (ctx, request) => {
    // Read the id out of the address.
    const id = new URL(request.url).searchParams.get("id");
    // Look the piece up in the database. "? ... : null" means: if there is
    // an id, look it up; otherwise use null (nothing). ".catch(() => null)"
    // also turns a badly formed id into null instead of an error.
    const piece = id
      ? await ctx.runQuery(internal.pieces.get, { id: id as Id<"setPieces"> }).catch(() => null)
      : null;
    // No such piece: answer 404, the web's code for "not found".
    if (!piece) return new Response("Not found", { status: 404, headers: CORS });
    // Draw a 180×220 card with the piece's name in 18px letters.
    return svgResponse(placeholderSvg(piece.name, 180, 220, 18));
  }),
});

// DOOR: GET /backdrop-image?id=...
// Same as above, but for backdrops, drawn wide (1600×900) with big letters.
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

// ---------------------------------------------------------------------------
// BACKSTAGE
// NOT YET PROTECTED: anyone who finds these two addresses can add things to
// the library. Add a password check here before the site is published.
// ---------------------------------------------------------------------------

// DOOR: POST /backstage/upload-url
// The Image Picker on the backstage page asks here and gets back
// { "uploadUrl": "..." }: a one-time address in Convex's file
// storage where it can send the picture directly. Convex answers that
// upload with the stored file's id, which the picker puts in the form.
http.route({
  path: "/backstage/upload-url",
  method: "POST",
  handler: httpAction(async (ctx) => {
    const uploadUrl = await ctx.storage.generateUploadUrl();
    return Response.json({ uploadUrl }, { headers: CORS });
  }),
});

// The browser's "am I allowed?" knock before the POST above (see /pick).
http.route({
  path: "/backstage/upload-url",
  method: "OPTIONS",
  handler: httpAction(async () => new Response(null, { headers: CORS })),
});

// DOOR: POST /backstage/add
// Framer sends the backstage form here when it's submitted (this address is
// set as the form's webhook in Framer). The form's fields arrive by their
// names; the one we need is "Image", the stored file's id from the Image
// Picker.
http.route({
  path: "/backstage/add",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    // Framer may send the fields as JSON or as a classic web form; read both.
    const type = request.headers.get("content-type") ?? "";
    const fields: Record<string, unknown> = type.includes("json")
      ? await request.json()
      : Object.fromEntries(await request.formData());
    console.log("[backstage] form fields:", Object.keys(fields).join(", "));

    if (typeof fields.Image !== "string" || !fields.Image) {
      return Response.json({ error: "No image uploaded." }, { status: 400 });
    }

    // Pixelating and asking Claude takes a few seconds, so don't make Framer
    // wait: schedule the work to start right away (0 ms) and answer "OK".
    await ctx.scheduler.runAfter(0, internal.backstage.processUpload, {
      storageId: fields.Image as Id<"_storage">,
    });
    return Response.json({ ok: true });
  }),
});

// Hand the list of doors to Convex.
export default http;
