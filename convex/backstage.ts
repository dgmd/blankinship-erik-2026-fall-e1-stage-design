// ============================================================================
// backstage.ts: turns an uploaded picture into a new set piece or backdrop.
//
// THE STEPS, IN ORDER (started by the /backstage/add door in http.ts):
// 1. Load the uploaded file from Convex's file storage and decode it into
//    pixels.
// 2. Show Claude a small copy of the picture and ask whether it's a set
//    piece or a backdrop, plus a name, a short description and some tags.
//    (Claude needs these words later, when it picks scenery for a play.)
//    For a set piece, Claude also draws a box around the main subject, and
//    we cut away everything outside it (plus a little margin).
// 3. PIXELATE it: shrink it onto a small grid (45×55 for a set piece,
//    300×200 for a backdrop), snap every pixel to a 16-color retro palette,
//    then blow it back up so each grid pixel becomes a 4×4 block. The result
//    is already the exact size Framer shows it at, so Framer does nothing
//    special to display it.
// 4. Save the pixelated picture and add the new row to the library. The
//    original upload is kept too, for reference (the row points to it).
//
// Uploads over 2 MB are refused and deleted. (The picker in Framer refuses
// them first, with a friendly message; this is the safety net.)
//
// "use node" (below) asks Convex to run this file in Node.js, a fuller
// JavaScript environment that the image library needs.
// ============================================================================
"use node";

// Borrow ready-made tools.
// - Anthropic: the helper library for talking to Claude (see pick.ts).
// - Jimp: an image library that reads and writes PNG and JPEG files.
// - internal: lets us call other backend functions.
// - internalAction: a backend function that may do slow outside work.
// - v: describes the inputs a function accepts.
import Anthropic from "@anthropic-ai/sdk";
import { Jimp } from "jimp";
import { z } from "zod";
import { internal } from "./_generated/api";
import { internalAction } from "./_generated/server";
import { v } from "convex/values";

// Which Claude model writes the descriptions (same one that picks scenery).
const MODEL = "claude-sonnet-5-5";

// The largest upload we accept: 2 MB (2 × 1024 × 1024 bytes).
const MAX_UPLOAD_BYTES = 2 * 1024 * 1024;

// How big one "art pixel" is on screen: 4 means each one is a 4×4 block.
const BLOCK = 4;

// The grid each kind of picture is redrawn on, in art pixels.
// Multiply by BLOCK to get the on-screen size Framer uses:
// set piece 45×55 → 180×220, backdrop 300×200 → 1200×800.
const GRID = {
  piece: { width: 45, height: 55 },
  backdrop: { width: 300, height: 200 },
};

// The 16-color palette, borrowed from the PICO-8 retro game console.
// Each color is written as a hex code: two digits each for red, green and
// blue. Every pixel in every picture gets snapped to the closest of these.
const PALETTE = [
  "000000", "1D2B53", "7E2553", "008751", "AB5236", "5F574F", "C2C3C7", "FFF1E8",
  "FF004D", "FFA300", "FFEC27", "00E436", "29ADFF", "83769C", "FF77A8", "FFCCAA",
].map((hex) => [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16)));

// A pixel: red, green, blue (each 0–255) and alpha, meaning how solid it is
// (0 = fully see-through, 255 = fully solid).
type Pixel = [number, number, number, number];

// A picture as a plain grid of pixels.
type Grid = { width: number; height: number; pixels: Pixel[] };

// ---------------------------------------------------------------------------
// processUpload: the starting point, scheduled by http.ts after an upload.
// ---------------------------------------------------------------------------
export const processUpload = internalAction({
  args: { storageId: v.id("_storage") },
  handler: async (ctx, { storageId }) => {
    // "try ... catch": if any step fails, jump to "catch", which deletes
    // the upload so failed ones don't pile up. Successful ones are kept.
    try {
      // 1. Load the file and decode it into pixels.
      const blob = await ctx.storage.get(storageId);
      if (!blob) throw new Error("Upload not found.");
      if (blob.size > MAX_UPLOAD_BYTES) throw new Error(`Upload too big: ${blob.size} bytes (limit 2 MB).`);
      const image = await Jimp.read(Buffer.from(await blob.arrayBuffer()));
      const source: Grid = {
        width: image.bitmap.width,
        height: image.bitmap.height,
        pixels: toPixels(image.bitmap.data),
      };

      // 2. Ask Claude about a small (up to 512 pixels wide) copy of the
      //    original, which is easier to recognize than the tiny pixel art.
      const preview = await toPng(shrink(source, 512), 1);
      const { kind, ...rest } = await describe(preview);

      // For a set piece, keep only the part inside Claude's box around the
      // subject. That throws away most of a busy photo's background.
      const { subject, ...meta } = rest;
      const subjectOnly = kind === "piece" ? crop(source, subject) : source;

      // 3. Pixelate it, in the shape that suits what Claude says it is.
      const art = pixelate(subjectOnly, kind);
      const png = await toPng(art, BLOCK);

      // 4. Save the pixel art and add it to the library.
      const imageStorageId = await ctx.storage.store(new Blob([new Uint8Array(png)], { type: "image/png" }));
      await ctx.runMutation(internal.pieces.add, { kind, ...meta, imageStorageId, originalStorageId: storageId });
      console.log(`[backstage] added ${kind} "${meta.name}"`);
    } catch (err) {
      // Write the problem to the Convex logs (Dashboard → Logs) and stop.
      console.error("[backstage] upload failed:", err);
      await ctx.storage.delete(storageId);
    }
  },
});

// ---------------------------------------------------------------------------
// PIXEL HELPERS
// ---------------------------------------------------------------------------

// Jimp keeps pixels as one long list of numbers: R, G, B, A, R, G, B, A, ...
// This groups every four numbers into one Pixel.
function toPixels(data: Uint8Array | Buffer): Pixel[] {
  const pixels: Pixel[] = [];
  for (let i = 0; i < data.length; i += 4) pixels.push([data[i], data[i + 1], data[i + 2], data[i + 3]]);
  return pixels;
}

// Turns a grid into a PNG file. `block` makes each pixel a block×block
// square (1 keeps the size unchanged).
async function toPng(grid: Grid, block: number): Promise<Buffer> {
  const out = new Jimp({ width: grid.width * block, height: grid.height * block, color: 0x00000000 });
  const data = out.bitmap.data;
  for (let y = 0; y < out.bitmap.height; y++) {
    for (let x = 0; x < out.bitmap.width; x++) {
      // Which grid pixel does this screen pixel belong to? (Math.floor
      // rounds down, so 0–3 → 0, 4–7 → 1, and so on.)
      const p = grid.pixels[Math.floor(y / block) * grid.width + Math.floor(x / block)];
      data.set(p, (y * out.bitmap.width + x) * 4);
    }
  }
  return out.getBuffer("image/png");
}

// The average color of a rectangle of the source picture. Fully
// see-through pixels don't count toward the color (only toward the alpha),
// so a piece's edges don't turn grey. Coordinates may be fractions; we
// include every source pixel the rectangle touches.
function average(src: Grid, x0: number, y0: number, x1: number, y1: number): Pixel {
  let r = 0, g = 0, b = 0, a = 0, n = 0;
  const xs = Math.max(0, Math.floor(x0)), xe = Math.min(src.width, Math.max(xs + 1, Math.ceil(x1)));
  const ys = Math.max(0, Math.floor(y0)), ye = Math.min(src.height, Math.max(ys + 1, Math.ceil(y1)));
  for (let y = ys; y < ye; y++) {
    for (let x = xs; x < xe; x++) {
      const [pr, pg, pb, pa] = src.pixels[y * src.width + x];
      r += pr * pa; g += pg * pa; b += pb * pa; a += pa; n++;
    }
  }
  if (a === 0) return [0, 0, 0, 0];
  return [r / a, g / a, b / a, a / n];
}

// Shrinks a picture so it's at most `max` pixels wide and tall, keeping its
// shape. Used for the copy Claude looks at.
function shrink(src: Grid, max: number): Grid {
  const s = Math.min(1, max / Math.max(src.width, src.height));
  const width = Math.max(1, Math.round(src.width * s));
  const height = Math.max(1, Math.round(src.height * s));
  const pixels: Pixel[] = [];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = average(src, x / s, y / s, (x + 1) / s, (y + 1) / s);
      pixels.push(p.map(Math.round) as Pixel);
    }
  }
  return { width, height, pixels };
}

// Cuts out the part of a picture inside a box. The box's edges are
// fractions of the picture's size (0 = left/top edge, 1 = right/bottom
// edge), as Claude gives them. We add a margin of 5% of the box's size on
// every side, so a slightly-too-tight box doesn't clip the subject, and so
// the edges of the cut-out are mostly background (clearBackground relies on
// that).
function crop(src: Grid, box: { left: number; top: number; right: number; bottom: number }): Grid {
  // Keep a number between 0 and 1, in case Claude's box spills over.
  const clamp = (n: number) => Math.min(1, Math.max(0, n));
  const padX = (box.right - box.left) * 0.05, padY = (box.bottom - box.top) * 0.05;
  const x0 = Math.floor(clamp(box.left - padX) * src.width);
  const x1 = Math.ceil(clamp(box.right + padX) * src.width);
  const y0 = Math.floor(clamp(box.top - padY) * src.height);
  const y1 = Math.ceil(clamp(box.bottom + padY) * src.height);
  // A box that makes no sense (empty or back to front): keep everything.
  if (x1 - x0 < 2 || y1 - y0 < 2) return src;
  const pixels: Pixel[] = [];
  for (let y = y0; y < y1; y++) pixels.push(...src.pixels.slice(y * src.width + x0, y * src.width + x1));
  return { width: x1 - x0, height: y1 - y0, pixels };
}

// The palette color closest to a color. "Closest" uses a formula
// ("redmean") that matches how human eyes judge color differences better
// than plain distance does.
function nearest(r: number, g: number, b: number): number[] {
  let best = PALETTE[0], bestD = Infinity;
  for (const c of PALETTE) {
    const rm = (r + c[0]) / 2;
    const dr = r - c[0], dg = g - c[1], db = b - c[2];
    const d = (2 + rm / 256) * dr * dr + 4 * dg * dg + (2 + (255 - rm) / 256) * db * db;
    if (d < bestD) { bestD = d; best = c; }
  }
  return best;
}

// Redraws a picture on the small grid for its kind, in palette colors.
// - A backdrop fills its whole grid; anything that doesn't fit is trimmed
//   evenly from the edges ("cover"), and it is always fully solid.
// - A set piece fits inside its grid without trimming ("contain"), sitting
//   on the bottom edge (so it stands on the stage floor) and centered left
//   to right. The leftover space is see-through.
function pixelate(src: Grid, kind: "piece" | "backdrop"): Grid {
  const { width, height } = GRID[kind];
  // How much to shrink: "cover" uses the larger ratio, "contain" the smaller.
  const ratio = (kind === "backdrop" ? Math.max : Math.min)(width / src.width, height / src.height);
  // Where the shrunken picture sits on the grid.
  const drawnW = src.width * ratio, drawnH = src.height * ratio;
  const left = (width - drawnW) / 2;
  const top = kind === "backdrop" ? (height - drawnH) / 2 : height - drawnH;

  let pixels: Pixel[] = [];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      // The rectangle of the source picture that this grid pixel covers.
      const sx0 = (x - left) / ratio, sy0 = (y - top) / ratio;
      const outside = sx0 + 1 / ratio <= 0 || sy0 + 1 / ratio <= 0 || sx0 >= src.width || sy0 >= src.height;
      pixels.push(outside ? [0, 0, 0, 0] : average(src, sx0, sy0, sx0 + 1 / ratio, sy0 + 1 / ratio));
    }
  }

  // A set piece drawn on paper or photographed on a plain background has no
  // see-through parts, so it would show up as a box. If the upload has no
  // see-through pixels at all, clear its background.
  const solidUpload = src.pixels.every((p) => p[3] === 255);
  if (kind === "piece" && solidUpload) {
    pixels = clearBackground({ width, height, pixels });
    pixels = removeSpecks({ width, height, pixels });
  }

  // Snap every pixel to the palette. A pixel is either fully solid or fully
  // see-through (retro art has no "half see-through"); backdrops are always solid.
  pixels = pixels.map(([r, g, b, a]) => {
    if (kind === "piece" && a < 128) return [0, 0, 0, 0];
    const [nr, ng, nb] = nearest(r, g, b);
    return [nr, ng, nb, 255];
  });
  return { width, height, pixels };
}

// Finds the background and makes it see-through, like a paint-bucket tool.
//
// HOW IT GUESSES THE BACKGROUND: it looks at the pixels around the edge of
// the picture. After cropping to Claude's box, those are mostly background:
// sky, walls, pavement. It snaps each one to the palette and counts the
// colors. Any palette color that makes up at least 10% of the edge counts as
// a background color. (Bits of the subject that touch the edge, like feet on
// the floor, are usually too few to count.)
//
// Then, starting from every edge pixel, it spreads inward through connected
// pixels in a background color, making them see-through. It stops at
// anything else, so the subject in the middle stays. The margin around a
// fitted piece is already see-through and simply gets passed through.
function clearBackground(grid: Grid): Pixel[] {
  const { width, height } = grid;
  const pixels = grid.pixels.map((p) => [...p] as Pixel);
  // Each pixel's nearest palette color, as its position in PALETTE
  // (-1 for pixels that are already see-through).
  const colorOf = pixels.map((p) => (p[3] < 128 ? -1 : PALETTE.indexOf(nearest(p[0], p[1], p[2]))));

  // The edge pixels: the top and bottom rows, and the left and right columns.
  const edge: number[] = [];
  for (let x = 0; x < width; x++) edge.push(x, (height - 1) * width + x);
  for (let y = 0; y < height; y++) edge.push(y * width, y * width + width - 1);

  // Count the palette colors along the edge (only solid pixels count).
  const counts = new Map<number, number>();
  let solid = 0;
  for (const i of edge) {
    if (colorOf[i] < 0) continue;
    counts.set(colorOf[i], (counts.get(colorOf[i]) ?? 0) + 1);
    solid++;
  }
  // The background colors: those making up 10% or more of the edge.
  const background = new Set([...counts].filter(([, n]) => n >= solid * 0.1).map(([c]) => c));
  const isBackground = (i: number) => colorOf[i] < 0 || background.has(colorOf[i]);

  // Visit pixels from a to-do list, starting with every edge pixel.
  const seen = new Uint8Array(width * height);
  const todo = [...edge];
  while (todo.length) {
    const i = todo.pop()!;
    if (seen[i] || !isBackground(i)) continue;
    seen[i] = 1;
    pixels[i] = [0, 0, 0, 0];
    // Add the neighbors to the right, left, below and above.
    const x = i % width;
    if (x > 0) todo.push(i - 1);
    if (x < width - 1) todo.push(i + 1);
    if (i >= width) todo.push(i - width);
    if (i < (height - 1) * width) todo.push(i + width);
  }
  return pixels;
}

// Clearing the background can leave little islands behind: specks of
// background that the paint bucket couldn't reach. This finds every island
// of solid pixels (pixels touching each other, diagonals included), keeps
// the biggest one (the subject) and any island at least 10% of its size
// (like a hand that ended up separate), and makes the rest see-through.
function removeSpecks(grid: Grid): Pixel[] {
  const { width, height } = grid;
  const pixels = grid.pixels.map((p) => [...p] as Pixel);
  // island[i] says which island pixel i belongs to (0 = none / see-through).
  const island = new Int32Array(width * height);
  const sizes: number[] = [0]; // sizes[n] = how many pixels island n has
  for (let start = 0; start < pixels.length; start++) {
    if (island[start] || pixels[start][3] < 128) continue;
    // A new island: spread from here to every touching solid pixel.
    const n = sizes.length;
    let size = 0;
    const todo = [start];
    island[start] = n;
    while (todo.length) {
      const i = todo.pop()!;
      size++;
      const x = i % width, y = Math.floor(i / width);
      // The 8 neighbors: left/right, up/down and the diagonals.
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx, ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          const j = ny * width + nx;
          if (island[j] || pixels[j][3] < 128) continue;
          island[j] = n;
          todo.push(j);
        }
      }
    }
    sizes.push(size);
  }
  const biggest = Math.max(...sizes);
  for (let i = 0; i < pixels.length; i++) {
    if (island[i] && sizes[island[i]] < biggest * 0.1) pixels[i] = [0, 0, 0, 0];
  }
  return pixels;
}

// ---------------------------------------------------------------------------
// ASKING CLAUDE WHAT IT IS, AND FOR A NAME, DESCRIPTION AND TAGS
// ---------------------------------------------------------------------------

// The shape of Claude's answer, used both to instruct Claude (as a JSON
// schema, like the one in pick.ts) and to double-check what comes back.
const Meta = z.object({
  kind: z.enum(["piece", "backdrop"]),
  name: z.string(),
  description: z.string(),
  tags: z.array(z.string()),
  subject: z.object({ left: z.number(), top: z.number(), right: z.number(), bottom: z.number() }),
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
            kind: { type: "string", enum: ["piece", "backdrop"] },
            name: { type: "string" },
            description: { type: "string" },
            tags: { type: "array", items: { type: "string" } },
            subject: {
              type: "object",
              properties: {
                left: { type: "number" },
                top: { type: "number" },
                right: { type: "number" },
                bottom: { type: "number" },
              },
              required: ["left", "top", "right", "bottom"],
              additionalProperties: false,
            },
          },
          required: ["kind", "name", "description", "tags", "subject"],
          additionalProperties: false,
        },
      },
    },
    system: `You catalog scenery for a small toy theater. Another assistant will later read your entries,
without seeing the pictures, to choose scenery that fits a play. So describe what the picture shows plainly.
- kind: "piece" if it shows one object or character that could stand on stage as a prop (a lighthouse,
  a throne, a tree, a boat); "backdrop" if it shows a whole scene or place to paint behind the stage
  (a seascape, a palace hall, a night sky).
- name: 1 to 3 words, Title Case, e.g. "Lighthouse" or "Stormy Sea".
- description: one short sentence about what it looks like, e.g. "A striped lighthouse on a rocky base."
- tags: 3 to 6 lowercase words for settings, moods and stories it suits, e.g. ["sea", "storm", "night", "coast"].
- subject: a box around the main object or character (the one you named), as fractions of the picture's
  width and height: left and right from 0 (left edge) to 1 (right edge), top and bottom from 0 (top edge)
  to 1 (bottom edge). Include all of it (head to toe, every limb or branch) but as little else as possible.
  For a backdrop, give the whole picture: 0, 0, 1, 1.`,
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
