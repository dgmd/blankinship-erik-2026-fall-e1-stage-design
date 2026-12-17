// ============================================================================
// http.ts: the backend's "doors" on the web.
//
// The Framer site and the visitor's browser talk to the backend by visiting
// web addresses, just like loading a page. Each address below is a door
// (a "route") with a job:
//
//   POST /pick            the visitor describes a scene (Curtain Up or
//                         Change Scene); we answer with the staging
//   POST /say             the visitor's puppet speaks; the partner replies
//   POST /costume         both puppets change clothes (and maybe faces)
//   POST /face            the visitor picked new faces; the partner reacts
//   GET /status           is there a backdrop yet? (the curtain waits)
//   (each also answers OPTIONS, a permission check browsers do first)
//   GET /backdrop-image   draws a placeholder picture for a backdrop
//   GET /fabric-image     draws a placeholder pattern for a fabric
//   POST /backstage/upload-url  gives the backstage Image Picker a one-time
//                         address to upload a picture to
//   POST /backstage/add   the backstage form (sent by Framer) says "add this
//                         uploaded picture to the library"; Claude decides
//                         whether it's a backdrop or a fabric
//
// The full addresses start with your deployment's address, CONVEX_SITE_URL
// in .env.local.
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
import type { ActionCtx } from "./_generated/server";
import type { Id } from "./_generated/dataModel";
import { cleanFaces } from "./faces";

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

// ---------------------------------------------------------------------------
// THE SHOW: the doors the Framer stage uses. Each takes JSON and answers
// with JSON. Errors come back with status 400 and { "error": "..." }.
// ---------------------------------------------------------------------------

// Finds the visitor's IP address. Requests pass through a few computers on
// the way here; each one adds an address to the x-forwarded-for header,
// separated by commas. The first one is the visitor.
function visitorIp(request: Request) {
  return request.headers.get("x-forwarded-for")?.split(",")[0].trim() || undefined;
}

// Adds a door that accepts JSON, plus the browser's OPTIONS "am I allowed?"
// knock that comes before it. `answer` does the work and returns the reply.
function jsonDoor(path: string, answer: (ctx: ActionCtx, body: Record<string, unknown>, request: Request) => Promise<unknown>) {
  http.route({
    path,
    method: "POST",
    handler: httpAction(async (ctx, request) => {
      // "try" means: attempt these steps; if anything fails, jump to
      // "catch" and send back a polite error instead of crashing.
      try {
        const body = (await request.json()) as Record<string, unknown>;
        return Response.json(await answer(ctx, body, request), { headers: CORS });
      } catch (err) {
        // Convex wraps errors like "Uncaught Error: <message>\n at handler...".
        // Keep just the message, so Framer can show it to the visitor.
        let message = (err instanceof Error ? err.message : String(err)).split("\n")[0];
        message = message.replace(/^Uncaught \w*Error: /, "");
        // A sceneId that isn't a real id means the scene is gone.
        if (message.startsWith("ArgumentValidationError")) message = "That scene has ended. Raise the curtain again.";
        return Response.json({ error: message }, { status: 400, headers: CORS });
      }
    }),
  });
  http.route({ path, method: "OPTIONS", handler: httpAction(async () => new Response(null, { headers: CORS })) });
}

// Checks that a field is text, or stops with an error.
function text(body: Record<string, unknown>, field: string): string {
  const value = body[field];
  if (typeof value !== "string") throw new Error(`Expected "${field}" to be text.`);
  return value;
}

// DOOR: POST /pick   { text, sceneId?, faces? }
// Curtain Up (no sceneId) or Change Scene (the current sceneId, so the
// puppets keep their costumes). Answers with the new scene: its sceneId,
// backdrop, both costumes and the partner's opening line (see scenes.ts).
// `faces` is the Emoji Head picker's list, the faces Claude may choose from.
jsonDoor("/pick", (ctx, body, request) =>
  ctx.runAction(internal.scenes.start, {
    text: text(body, "text"),
    ip: visitorIp(request),
    previousSceneId: typeof body.sceneId === "string" && body.sceneId ? (body.sceneId as Id<"scenes">) : undefined,
    faces: cleanFaces(body.faces),
  }),
);

// DOOR: POST /say   { sceneId, text }
// The visitor's puppet speaks. Answers { puppetLine, partnerLine, puppet?, partner? }
// (a puppet comes back only when its costume or face changed).
jsonDoor("/say", (ctx, body) =>
  ctx.runAction(internal.scenes.say, { sceneId: text(body, "sceneId") as Id<"scenes">, text: text(body, "text") }),
);

// DOOR: POST /costume   { sceneId, text }
// Costume change: Claude dresses both puppets as described. Answers
// { puppet: { shirt, pants, face }, partner: { shirt, pants, face }, puppetLine, partnerLine }.
jsonDoor("/costume", (ctx, body) =>
  ctx.runAction(internal.scenes.dress, { sceneId: text(body, "sceneId") as Id<"scenes">, text: text(body, "text") }),
);
// DOOR: POST /face   { sceneId, puppet?, partner? }
// The visitor clicked a head and picked a face: `puppet` and/or `partner` is
// the new emoji. Noted in the scene, and the partner reacts. Answers
// { partnerLine } (empty if nothing actually changed).
jsonDoor("/face", (ctx, body) => {
  const face = (field: string) => (typeof body[field] === "string" ? (body[field] as string) : undefined);
  return ctx.runAction(internal.scenes.reactToFaces, {
    sceneId: text(body, "sceneId") as Id<"scenes">,
    puppet: face("puppet"),
    partner: face("partner"),
  });
});

// DOOR: GET /status
// Answers { ready, backdrops, fabrics }. The Framer stage asks this before
// letting the curtain open: `ready` is false until Backstage has at least
// one backdrop.
http.route({
  path: "/status",
  method: "GET",
  handler: httpAction(async (ctx) =>
    Response.json(await ctx.runQuery(internal.library.status, {}), {
      headers: { ...CORS, "Cache-Control": "no-store" },
    }),
  ),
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

// Draws a repeating pattern for a fabric that has no picture yet: stripes,
// dots, checks or zigzags (chosen by the name), in two colors.
function fabricSvg(name: string) {
  const hash = [...name].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
  const bg = PALETTE[hash % PALETTE.length];
  const fg = ["#f0ebdf", "#d4a73a", "#1d2b53", "#ff77a8"][(hash >> 3) % 4];
  const motifs = [
    `<rect width="20" height="40" fill="${fg}"/>`, // stripes
    `<circle cx="20" cy="20" r="9" fill="${fg}"/>`, // dots
    `<rect width="20" height="20" fill="${fg}"/><rect x="20" y="20" width="20" height="20" fill="${fg}"/>`, // checks
    `<path d="M0 30 L10 10 L20 30 L30 10 L40 30" stroke="${fg}" stroke-width="6" fill="none"/>`, // zigzag
  ];
  return `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400" viewBox="0 0 400 400">
<defs><pattern id="p" width="40" height="40" patternUnits="userSpaceOnUse">${motifs[(hash >> 5) % motifs.length]}</pattern></defs>
<rect width="400" height="400" fill="${bg}"/><rect width="400" height="400" fill="url(#p)"/>
</svg>`;
}

// DOOR: GET /fabric-image?id=...
// The part after "?" is a query: extra details in the address. Here it's
// the id of the fabric to draw.
http.route({
  path: "/fabric-image",
  method: "GET",
  handler: httpAction(async (ctx, request) => {
    const id = new URL(request.url).searchParams.get("id");
    // ".catch(() => null)" turns a badly formed id into "not found".
    const fabric = id
      ? await ctx.runQuery(internal.library.getFabric, { id: id as Id<"fabrics"> }).catch(() => null)
      : null;
    if (!fabric) return new Response("Not found", { status: 404, headers: CORS });
    return svgResponse(fabricSvg(fabric.name));
  }),
});

// DOOR: GET /backdrop-image?id=...
// A labeled card for a backdrop that has no picture yet, drawn wide
// (1600×900) with big letters.
http.route({
  path: "/backdrop-image",
  method: "GET",
  handler: httpAction(async (ctx, request) => {
    const id = new URL(request.url).searchParams.get("id");
    const backdrop = id
      ? await ctx.runQuery(internal.library.getBackdrop, { id: id as Id<"backdrops"> }).catch(() => null)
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

    // Resizing and asking Claude takes a few seconds, so don't make Framer
    // wait: schedule the work to start right away (0 ms) and answer "OK".
    await ctx.scheduler.runAfter(0, internal.backstage.processUpload, {
      storageId: fields.Image as Id<"_storage">,
    });
    return Response.json({ ok: true });
  }),
});

// Hand the list of doors to Convex.
export default http;
