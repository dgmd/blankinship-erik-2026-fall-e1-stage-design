import { internalMutation, internalQuery } from "./_generated/server";
import { v } from "convex/values";

export const listForPicker = internalQuery({
  args: {},
  handler: async (ctx) => {
    const pieces = await ctx.db.query("setPieces").collect();
    return pieces.map((p) => ({
      id: p._id,
      name: p.name,
      description: p.description,
      tags: p.tags,
      imageStorageId: p.imageStorageId,
    }));
  },
});

export const get = internalQuery({
  args: { id: v.id("setPieces") },
  handler: async (ctx, { id }) => ctx.db.get(id),
});

export const listBackdrops = internalQuery({
  args: {},
  handler: async (ctx) => {
    const backdrops = await ctx.db.query("backdrops").collect();
    return backdrops.map((b) => ({
      id: b._id,
      name: b.name,
      description: b.description,
      tags: b.tags,
      imageStorageId: b.imageStorageId,
    }));
  },
});

export const getBackdrop = internalQuery({
  args: { id: v.id("backdrops") },
  handler: async (ctx, { id }) => ctx.db.get(id),
});

const SEED: { name: string; description: string; tags: string[] }[] = [
  { name: "Ship's Wheel", description: "A weathered wooden helm with brass spokes.", tags: ["sea", "ship", "voyage", "pirate"] },
  { name: "Lighthouse", description: "A striped lighthouse on a rocky base.", tags: ["sea", "coast", "storm", "night"] },
  { name: "Rowboat", description: "A small wooden rowboat with two oars.", tags: ["sea", "lake", "escape", "fishing"] },
  { name: "Throne", description: "A tall gilded throne with red cushions.", tags: ["royal", "castle", "power", "court"] },
  { name: "Castle Tower", description: "A stone tower with a pointed roof and arrow slits.", tags: ["castle", "medieval", "royal", "siege"] },
  { name: "Palm Tree", description: "A leaning palm tree with coconuts.", tags: ["island", "beach", "tropical", "shipwreck"] },
  { name: "Street Lamp", description: "A cast-iron gas lamp glowing at night.", tags: ["city", "night", "street", "victorian"] },
  { name: "Park Bench", description: "A green wooden bench with iron armrests.", tags: ["city", "park", "romance", "waiting"] },
  { name: "Wooden Door", description: "A heavy arched door with iron studs.", tags: ["house", "mystery", "entrance", "castle"] },
  { name: "Crescent Moon", description: "A hanging painted crescent moon.", tags: ["night", "dream", "sky", "romance"] },
  { name: "Kitchen Table", description: "A farmhouse table with mismatched chairs.", tags: ["home", "family", "dinner", "drama"] },
  { name: "Bookshelf", description: "A tall shelf crammed with old books.", tags: ["library", "study", "mystery", "home"] },
  { name: "Cactus", description: "A tall saguaro cactus.", tags: ["desert", "western", "heat", "frontier"] },
  { name: "Telephone Booth", description: "A red telephone box with glass panes.", tags: ["city", "london", "call", "street"] },
  { name: "Campfire", description: "A crackling campfire ringed with stones.", tags: ["forest", "camping", "night", "story"] },
  { name: "Rocket", description: "A silver retro rocket on its fins.", tags: ["space", "future", "launch", "adventure"] },
];

// Placeholder library so the stage works end to end before backstage exists.
// Run once: npx convex run pieces:seed
export const seed = internalMutation({
  args: {},
  handler: async (ctx) => {
    const existing = await ctx.db.query("setPieces").first();
    if (existing) return "already seeded";
    for (const piece of SEED) await ctx.db.insert("setPieces", piece);
    return `seeded ${SEED.length} pieces`;
  },
});

const BACKDROP_SEED: { name: string; description: string; tags: string[] }[] = [
  { name: "Stormy Sea", description: "Dark rolling waves under heavy clouds and lightning.", tags: ["sea", "storm", "night", "ship"] },
  { name: "Palace Hall", description: "Marble columns, red drapes and chandeliers.", tags: ["royal", "castle", "ball", "court"] },
  { name: "City at Night", description: "Rooftops and lit windows under a dark sky.", tags: ["city", "night", "street", "mystery"] },
  { name: "Deep Forest", description: "Tall trees and dappled green light.", tags: ["forest", "camping", "fairy tale", "adventure"] },
  { name: "Desert Sunset", description: "Orange sand dunes and mesas at dusk.", tags: ["desert", "western", "heat", "frontier"] },
  { name: "Starry Space", description: "A black sky full of stars and a ringed planet.", tags: ["space", "moon", "future", "dream"] },
  { name: "Cozy Parlor", description: "Wallpapered room with a fireplace and a window.", tags: ["home", "family", "drama", "library"] },
  { name: "Tropical Beach", description: "Turquoise water, white sand and a bright sun.", tags: ["island", "beach", "tropical", "shipwreck"] },
];

// Placeholder backdrops so the stage works end to end before backstage exists.
// Run once: npx convex run pieces:seedBackdrops
export const seedBackdrops = internalMutation({
  args: {},
  handler: async (ctx) => {
    const existing = await ctx.db.query("backdrops").first();
    if (existing) return "already seeded";
    for (const backdrop of BACKDROP_SEED) await ctx.db.insert("backdrops", backdrop);
    return `seeded ${BACKDROP_SEED.length} backdrops`;
  },
});
