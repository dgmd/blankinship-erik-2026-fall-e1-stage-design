// ============================================================================
// library.ts: reading and filling the backdrop and fabric libraries.
//
// Convex has two main kinds of database functions:
// - a QUERY only READS from the database (it never changes anything);
// - a MUTATION WRITES to it: adds, changes or deletes rows.
// "internal" means only other backend code can call it. The public (and
// the Framer site) cannot call these directly, which keeps the data safe.
//
// Every function below has:
// - args: the inputs it expects ({} means none),
// - handler: the steps it runs. `ctx` ("context") is the toolbox Convex
//   hands it; ctx.db is the database.
// ============================================================================

import { internalMutation, internalQuery } from "./_generated/server";
import { v } from "convex/values";
import type { Id } from "./_generated/dataModel";

// Reads every backdrop, for Claude to choose from in scenes.ts.
export const listBackdrops = internalQuery({
  args: {},
  handler: async (ctx) => {
    const backdrops = await ctx.db.query("backdrops").collect();
    // Keep only the fields Claude needs, and rename _id to id.
    return backdrops.map((b) => ({
      id: b._id,
      name: b.name,
      description: b.description,
      tags: b.tags,
      voice: b.voice,
      imageStorageId: b.imageStorageId,
    }));
  },
});

// Reads every fabric. Works exactly like listBackdrops above.
export const listFabrics = internalQuery({
  args: {},
  handler: async (ctx) => {
    const fabrics = await ctx.db.query("fabrics").collect();
    return fabrics.map((f) => ({
      id: f._id,
      name: f.name,
      description: f.description,
      tags: f.tags,
      imageStorageId: f.imageStorageId,
    }));
  },
});

// Reads one backdrop or fabric by its id (used to draw placeholders).
export const getBackdrop = internalQuery({
  args: { id: v.id("backdrops") },
  handler: async (ctx, { id }) => ctx.db.get(id),
});
export const getFabric = internalQuery({
  args: { id: v.id("fabrics") },
  handler: async (ctx, { id }) => ctx.db.get(id),
});

// ---------------------------------------------------------------------------
// NO STARTER DATA: the library starts empty and fills up from Backstage
// uploads. The curtain stays shut until there's at least one backdrop
// (see `status`); until fabrics are uploaded, the puppets wear their plain
// default clothes.
// ---------------------------------------------------------------------------

// How full the library is. The /status door passes this to Framer, which
// keeps the Curtain Up button shut until `ready` is true.
export const status = internalQuery({
  args: {},
  handler: async (ctx) => {
    const backdrops = (await ctx.db.query("backdrops").collect()).length;
    const fabrics = (await ctx.db.query("fabrics").collect()).length;
    return { ready: backdrops > 0, backdrops, fabrics };
  },
});

// EMPTIES EVERYTHING: every row of every table, and every stored picture.
// Cannot be undone. Run by hand:  npx convex run library:wipe
// Tables from the first version (setPieces, plays) are no longer in the
// schema, so they're named here by hand to clear their leftovers too.
export const wipe = internalMutation({
  args: {},
  handler: async (ctx) => {
    const report: Record<string, number> = {};
    for (const table of ["scenes", "backdrops", "fabrics", "setPieces", "plays"]) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const rows = await ctx.db.query(table as any).collect();
      for (const row of rows) await ctx.db.delete(row._id);
      report[table] = rows.length;
    }
    const files = await ctx.db.system.query("_storage").collect();
    for (const file of files) await ctx.storage.delete(file._id);
    report.files = files.length;
    return report;
  },
});

// Adds one new item to the library, after backstage.ts has stored the
// picture and Claude has described it. `kind` says which table it goes in.
export const add = internalMutation({
  args: {
    kind: v.union(v.literal("fabric"), v.literal("backdrop")),
    name: v.string(),
    description: v.string(),
    tags: v.array(v.string()),
    voice: v.optional(v.string()),
    imageStorageId: v.id("_storage"),
    originalStorageId: v.id("_storage"),
  },
  handler: async (ctx, { kind, voice, ...item }) => {
    // Every upload can be worn: a backdrop also becomes a fabric (a "Space
    // Station print" shirt is exactly the kind of thing this show is for).
    if (kind === "backdrop") {
      await ctx.db.insert("backdrops", { ...item, voice });
      await ctx.db.insert("fabrics", asFabric(item));
    } else {
      await ctx.db.insert("fabrics", item);
    }
  },
});

// How a backdrop is described when it's worn as a fabric.
function asFabric(item: { name: string; description: string; tags: string[]; imageStorageId?: Id<"_storage">; originalStorageId?: Id<"_storage"> }) {
  return {
    name: `${item.name} Print`,
    description: `A print of a backdrop picture: ${item.description}`,
    tags: item.tags,
    imageStorageId: item.imageStorageId,
    originalStorageId: item.originalStorageId,
  };
}

// One-off: backdrops uploaded before every upload became a fabric get their
// fabric now. Safe to run twice. Run:  npx convex run library:fabricsFromBackdrops
// (The reverse, fabric-only uploads getting a backdrop, needs Claude for the
// voice: see backstage:backdropsFromFabrics.)
export const fabricsFromBackdrops = internalMutation({
  args: {},
  handler: async (ctx) => {
    const fabrics = await ctx.db.query("fabrics").collect();
    const have = new Set(fabrics.map((f) => f.imageStorageId));
    const added: string[] = [];
    for (const b of await ctx.db.query("backdrops").collect()) {
      if (!b.imageStorageId || have.has(b.imageStorageId)) continue;
      await ctx.db.insert("fabrics", asFabric(b));
      added.push(b.name);
    }
    return added.length ? `added fabrics for: ${added.join(", ")}` : "nothing to add";
  },
});

// Gives the web address of a stored picture, for checking uploads by hand:
//   npx convex run library:fileUrl '{"id":"kg2..."}'
export const fileUrl = internalQuery({
  args: { id: v.id("_storage") },
  handler: async (ctx, { id }) => ctx.storage.getUrl(id),
});

// Fabrics that have no backdrop made from the same picture yet.
export const fabricsWithoutBackdrop = internalQuery({
  args: {},
  handler: async (ctx) => {
    const backdrops = await ctx.db.query("backdrops").collect();
    const have = new Set(backdrops.map((b) => b.imageStorageId));
    return (await ctx.db.query("fabrics").collect())
      .filter((f) => f.imageStorageId && !have.has(f.imageStorageId))
      .map((f) => ({ name: f.name, imageStorageId: f.imageStorageId!, originalStorageId: f.originalStorageId }));
  },
});

export const addBackdrop = internalMutation({
  args: {
    name: v.string(),
    description: v.string(),
    tags: v.array(v.string()),
    voice: v.string(),
    imageStorageId: v.id("_storage"),
    originalStorageId: v.optional(v.id("_storage")),
  },
  handler: async (ctx, item) => {
    await ctx.db.insert("backdrops", item);
  },
});
