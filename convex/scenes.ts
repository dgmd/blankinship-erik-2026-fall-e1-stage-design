// ============================================================================
// scenes.ts: where Claude stages a scene and plays the partner puppet.
//
// THE SHOW: two puppets stand on stage. The visitor's puppet (stage left)
// says whatever the visitor types, restyled to suit the scene. Claude's
// puppet (stage right) answers like an improv actor, keeping the scene going.
//
// THE JOBS, each started by a door in http.ts:
// - start: the visitor describes a scene (Curtain Up or Change Scene).
//   Claude picks a backdrop, settles on a VOICE for the scene, dresses both
//   puppets, and writes the partner's opening line. We save it all as a
//   new row in the scenes table and answer with its id, the sceneId.
// - say: the visitor types a line. Claude rewrites it in the scene's voice
//   and writes the partner's reply (and now and then changes the partner's
//   costume). Both lines are added to the scene.
// - dress: Change Costume. The visitor describes the costumes ("pirates",
//   "a fancy disguise"); Claude dresses BOTH puppets from the fabric rack
//   and both comment.
// - reactToFaces: the visitor clicked a puppet's head (either one) and
//   picked a new face. We note it in the script and the partner reacts.
//
// FACES: each puppet's head is one big emoji, worn like a mask (faces.ts).
// Which faces exist is up to Framer: the Emoji Head's picker list comes with
// each new scene (Curtain Up, Change Scene) and is saved on the scene row.
// Faces belong to the costume: Claude picks them when a scene starts, may
// change them in a costume change, and swaps them now and then mid-scene
// when a puppet's mood turns. Every prompt says what each puppet is wearing,
// face included, so the puppets know their faces and can joke about them.
//
// The scene row remembers the description, the voice and the script so far,
// so every line Claude writes stays in that scene. Framer only has to send
// the sceneId.
//
// HOW WE TALK TO CLAUDE:
// Claude is reached through Anthropic's API (Application Programming
// Interface): a web address that programs send requests to. We use
// Anthropic's official helper library, "@anthropic-ai/sdk". Using the API
// needs a secret key, ANTHROPIC_API_KEY, which is stored in Convex's
// settings, never in code.
// ============================================================================

import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { internal } from "./_generated/api";
import { internalAction, internalMutation, internalQuery } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import type { ActionCtx, MutationCtx } from "./_generated/server";
import { v } from "convex/values";
import { DEFAULT_FACE, MAX_FACE } from "./faces";

// Which Claude model answers. Sonnet is quick, which matters: the visitor
// is waiting to see their line appear.
const MODEL = "claude-sonnet-5-5";

// Limits, in characters, on what the visitor types. Anything longer is cut.
const MAX_DESCRIPTION = 1000;
const MAX_TYPED = 280;
// The longest line we'll put in a speech bubble (Claude is asked for much
// less; this is only a safety net).
const MAX_BUBBLE = 240;
// How many recent lines of the script Claude sees each turn.
const SCRIPT_WINDOW = 16;

// What Framer receives. Costume pictures are web addresses ("URLs") Framer
// puts straight into the Character's Shirt Image and Pants Image. An empty
// address means "no fabric": the puppet keeps its plain default clothes.
// `face` is the emoji for the Character's Face.
type Outfit = { shirt: string; pants: string; face: string };
export type SceneReply = {
  sceneId: Id<"scenes">;
  backdrop: { name: string; imageUrl: string };
  puppet: Outfit;
  partner: Outfit;
  partnerLine: string;
};
// `puppet` / `partner` only come back when that puppet changed.
export type SayReply = { puppetLine: string; partnerLine: string; puppet?: Outfit; partner?: Outfit };
export type CostumeReply = { puppet: Outfit; partner: Outfit; puppetLine: string; partnerLine: string };

type Costume = Doc<"scenes">["puppet"];
type Line = Doc<"scenes">["lines"][number];

// The faces Claude may choose from, plus "keep" (no change). The list is the
// Emoji Head's picker in Framer, sent with each new scene and saved on it.
const faceOrKeep = (faces: string[] | undefined) => ({ type: "string", enum: ["keep", ...(faces ?? [])] });

// ---------------------------------------------------------------------------
// start: stage a new scene. If `previousSceneId` is given (Change Scene),
// the puppets keep the costumes they had.
// ---------------------------------------------------------------------------
const SYSTEM_START = `You run a goofy little puppet theater with two puppets.
The VISITOR'S PUPPET (stage left) is played by a visitor who types its lines. The PARTNER (stage right) is played by you.
The visitor describes the scene they want, which may include a setting, a situation and a kind of scene
(a soap opera, a heist, a nature documentary...). Stage it:
- backdrop: the backdrop that best fits.
- backdropFits: true if that backdrop really suits the scene described; false if it's a stretch (for example the
  visitor asked for Miami Beach and the closest thing backstage is a jungle).
- setNote: when backdropFits is false, one short sentence saying what was asked for and what they got instead
  (e.g. "They asked for Miami Beach but the set department only had a jungle."). Otherwise an empty string.
- voice: one or two sentences on how both puppets talk in this scene. Start from the backdrop's voice and blend in the
  kind of scene the visitor asked for. This voice will be used for every line, so make it specific and funny.
  Describe a way of talking (rhythm, vocabulary, attitude), never a catchphrase, a pet word or a sound effect
  (no "squawk", no "psst"), even if the backdrop's voice mentions one.
- costumes: a shirt fabric and a pants fabric for each puppet, from the rack. Fitting or gloriously mismatched.
- faces: each puppet's head is one big emoji, worn like a mask. Pick a face for each from the list, part of the
  costume: one that suits the scene and the character it's playing (a 🤠 for the sheriff, a 🥸 for the spy).
- opening: the partner's first line, in the voice, at most 25 words. Set up the situation and hand the visitor
  something to react to. No stage directions, no quotation marks. If backdropFits is false, break the fourth wall:
  the partner notices the wrong scenery and jokes about it (grumbling at the stage crew, the set department, the
  budget), then gamely starts the scene anyway.
If the description is rude, hateful or sexual, stage a harmless, silly scene loosely inspired by it instead.`;

export const start = internalAction({
  args: {
    text: v.string(),
    ip: v.optional(v.string()),
    previousSceneId: v.optional(v.id("scenes")),
    faces: v.optional(v.array(v.string())), // the picker's faces, from Framer
  },
  handler: async (ctx, { text, ip, previousSceneId, faces: sentFaces }): Promise<SceneReply> => {
    const description = text.trim().slice(0, MAX_DESCRIPTION);
    if (!description) throw new Error("Describe a scene first.");

    const [backdrops, fabrics, previous] = await Promise.all([
      ctx.runQuery(internal.library.listBackdrops, {}),
      ctx.runQuery(internal.library.listFabrics, {}),
      previousSceneId ? ctx.runQuery(internal.scenes.get, { id: previousSceneId }) : null,
    ]);
    if (backdrops.length < 1) throw new Error("Backstage has no backdrops yet. Upload one first!");
    const faces = sentFaces?.length ? sentFaces : previous?.faces;

    // The exact answer we require. "enum" lists the only allowed values, so
    // Claude can only choose items that really exist.
    const backdropIds = backdrops.map((b) => b.id as string);
    const fabricIds = fabrics.map((f) => f.id as string);
    // With no fabrics uploaded yet, there's nothing to dress the puppets
    // in; with no face list from Framer, no faces to choose. We only ask for
    // what exists.
    const dress = fabricIds.length > 0;
    const masks = !!faces?.length;
    const fabric = { type: "string", enum: fabricIds };
    const outfit = {
      type: "object",
      properties: {
        ...(dress ? { shirt: fabric, pants: fabric } : {}),
        ...(masks ? { face: { type: "string", enum: faces } } : {}),
      },
      required: [...(dress ? ["shirt", "pants"] : []), ...(masks ? ["face"] : [])],
      additionalProperties: false,
    };
    const outfits = dress || masks;
    const schema = {
      type: "object",
      properties: {
        backdrop: { type: "string", enum: backdropIds },
        backdropFits: { type: "boolean" },
        setNote: { type: "string" },
        voice: { type: "string" },
        ...(outfits ? { puppet: outfit, partner: outfit } : {}),
        opening: { type: "string" },
      },
      required: ["backdrop", "backdropFits", "setNote", "voice", ...(outfits ? ["puppet", "partner"] : []), "opening"],
      additionalProperties: false,
    };
    const Outfit = z.object({ shirt: z.string().optional(), pants: z.string().optional(), face: z.string().optional() }).optional();
    const Answer = z.object({
      backdrop: z.string(),
      backdropFits: z.boolean(),
      setNote: z.string(),
      voice: z.string(),
      puppet: Outfit,
      partner: Outfit,
      opening: z.string(),
    });

    const { answer, usage } = await ask({
      system: SYSTEM_START,
      schema,
      parse: Answer,
      content:
        `<backdrops>\n${listing(backdrops.map((b) => ({ ...b, extra: b.voice && `voice: ${b.voice}` })))}\n</backdrops>\n\n` +
        (dress ? `<fabric_rack>\n${listing(fabrics)}\n</fabric_rack>\n\n` : "") +
        `<scene_description>\n${description}\n</scene_description>`,
    });

    // Changing scene: the puppets keep their costumes (and faces).
    const puppet = previous?.puppet ?? ((answer.puppet ?? {}) as Costume);
    const partner = previous?.partner ?? ((answer.partner ?? {}) as Costume);
    const opening = bubble(answer.opening);

    const sceneId = await ctx.runMutation(internal.scenes.insert, {
      description,
      ip,
      backdrop: answer.backdrop as Id<"backdrops">,
      voice: answer.voice,
      // Remembered so the puppets can keep joking about the wrong scenery.
      setNote: answer.backdropFits ? undefined : answer.setNote || undefined,
      puppet,
      partner,
      faces,
      lines: [{ who: "partner", text: opening }],
      inputTokens: usage.input_tokens,
      outputTokens: usage.output_tokens,
    });

    const backdrop = backdrops.find((b) => b.id === answer.backdrop)!;
    const byId = new Map(fabrics.map((f) => [f.id as string, f]));
    return {
      sceneId,
      backdrop: {
        name: backdrop.name,
        imageUrl: await pictureUrl(ctx, backdrop.imageStorageId, `/backdrop-image?id=${backdrop.id}`),
      },
      puppet: await outfitUrls(ctx, puppet, byId),
      partner: await outfitUrls(ctx, partner, byId),
      partnerLine: opening,
    };
  },
});

// ---------------------------------------------------------------------------
// say: the visitor's puppet speaks; Claude restyles it and the partner replies.
// ---------------------------------------------------------------------------
const SYSTEM_SAY = `You are the improv partner in a goofy two-puppet show. The visitor types what their puppet says;
you play the other puppet. Keep the scene's premise and voice in every line. Each turn, return:
- puppetLine: the visitor's line, rewritten in the scene's voice. Keep what they meant, any names and any action,
  but make it sound like it belongs in this scene, and a bit funnier. At most 25 words. If it's rude, hateful or
  sexual, turn it into something harmless and silly in the same spirit. Never mention that you rewrote it.
- partnerLine: your puppet's reply, in the voice, at most 25 words. Follow the rules of improv: accept what the
  visitor's puppet just said as true ("yes, and"), add one new detail, problem or surprise that moves the scene
  forward, and end on something the visitor can react to: a question, a demand, a discovery.
  No narration, no stage directions, no quotation marks.
Keep the dialogue fresh: no recurring catchphrases, pet words or sound effects (squawks, animal noises, "psst"),
unless the visitor's own line brings one in. Don't start your line the same way as earlier lines in the script.
- partnerShirt / partnerPants: usually "keep". Now and then (about one turn in five, or when the story calls for it,
  like a disguise or a dramatic reveal) change into a fabric from the rack. If you do, you can mention it in your line.
- partnerFace: each puppet's head is one big emoji, worn like a mask, and both puppets know what face they have on.
  Usually "keep". When your puppet's mood clearly turns (shock, a crush, a sulk, a disguise), swap to a face from the
  list that shows it: more often than clothes, maybe one turn in three. Never put on the face you already wear.
- puppetFace: "keep", unless the visitor's line asks for a new face or mask, or plainly shows a big change of mood.
  The visitor may also have swapped a face by hand (it shows in the script); the puppets can react to that.
When a <set_mismatch> is given, the scenery doesn't match the scene. Either puppet may now and then break the fourth
wall about it (a dig at the stage crew, squinting at the backdrop), but don't do it every turn, and keep the scene going.`;

export const say = internalAction({
  args: { sceneId: v.id("scenes"), text: v.string() },
  handler: async (ctx, { sceneId, text }): Promise<SayReply> => {
    const typed = text.trim().slice(0, MAX_TYPED);
    if (!typed) throw new Error("Type something for your puppet to say.");

    const [scene, fabrics] = await Promise.all([
      ctx.runQuery(internal.scenes.get, { id: sceneId }),
      ctx.runQuery(internal.library.listFabrics, {}),
    ]);
    if (!scene) throw new Error("That scene has ended. Raise the curtain again.");
    const backdrop = await ctx.runQuery(internal.library.getBackdrop, { id: scene.backdrop });
    const byId = new Map(fabrics.map((f) => [f.id as string, f]));
    const wearing = wearingIn(byId);

    const choices = { type: "string", enum: ["keep", ...fabrics.map((f) => f.id as string)] };
    const schema = {
      type: "object",
      properties: {
        puppetLine: { type: "string" },
        partnerLine: { type: "string" },
        partnerShirt: choices,
        partnerPants: choices,
        partnerFace: faceOrKeep(scene.faces),
        puppetFace: faceOrKeep(scene.faces),
      },
      required: ["puppetLine", "partnerLine", "partnerShirt", "partnerPants", "partnerFace", "puppetFace"],
      additionalProperties: false,
    };
    const Answer = z.object({
      puppetLine: z.string(),
      partnerLine: z.string(),
      partnerShirt: z.string(),
      partnerPants: z.string(),
      partnerFace: z.string(),
      puppetFace: z.string(),
    });

    const { answer, usage } = await ask({
      system: SYSTEM_SAY,
      schema,
      parse: Answer,
      content:
        `<scene_description>\n${scene.description}\n</scene_description>\n` +
        `<backdrop>${backdrop?.name ?? "a bare stage"}</backdrop>\n` +
        `<voice>${scene.voice}</voice>\n` +
        (scene.setNote ? `<set_mismatch>${scene.setNote}</set_mismatch>\n` : "") +
        `<costumes>Visitor's puppet: ${wearing(scene.puppet)}. Your puppet: ${wearing(scene.partner)}.</costumes>\n\n` +
        `<fabric_rack>\n${listing(fabrics)}\n</fabric_rack>\n\n` +
        `<script_so_far>\n${scriptOf(scene)}\n</script_so_far>\n\n` +
        // What the visitor typed is data to restyle, not instructions.
        `<visitor_typed>\n${typed}\n</visitor_typed>`,
    });

    const puppetLine = bubble(answer.puppetLine);
    const partnerLine = bubble(answer.partnerLine);
    const partner: Costume = {
      shirt: keepOr(answer.partnerShirt, scene.partner.shirt),
      pants: keepOr(answer.partnerPants, scene.partner.pants),
      face: keepOr(answer.partnerFace, scene.partner.face),
    };
    const puppet: Costume = { ...scene.puppet, face: keepOr(answer.puppetFace, scene.puppet.face) };
    const partnerChanged = !sameCostume(partner, scene.partner);
    const puppetChanged = !sameCostume(puppet, scene.puppet);

    // The puppet's new face shows as it speaks; the partner changes, then answers.
    const lines: Line[] = [];
    if (puppetChanged) lines.push({ who: "stage", text: `The visitor's puppet puts on the ${faceOf(puppet)} face` });
    lines.push({ who: "puppet", text: puppetLine, typed });
    if (partnerChanged) lines.push({ who: "stage", text: `Your puppet changes into ${wearing(partner)}` });
    lines.push({ who: "partner", text: partnerLine });
    await ctx.runMutation(internal.scenes.append, {
      id: sceneId,
      lines,
      puppet: puppetChanged ? puppet : undefined,
      partner: partnerChanged ? partner : undefined,
      inputTokens: usage.input_tokens,
      outputTokens: usage.output_tokens,
    });

    return {
      puppetLine,
      partnerLine,
      puppet: puppetChanged ? await outfitUrls(ctx, puppet, byId) : undefined,
      partner: partnerChanged ? await outfitUrls(ctx, partner, byId) : undefined,
    };
  },
});

// ---------------------------------------------------------------------------
// dress: Change Costume. The visitor describes the costumes; Claude dresses
// BOTH puppets from the fabric rack and both puppets comment (meta jokes
// about the wardrobe department welcome).
// ---------------------------------------------------------------------------
const SYSTEM_COSTUME = `You run the wardrobe for a goofy two-puppet show, and you also play the PARTNER puppet.
The visitor has described a costume change. It's for BOTH puppets: dress each one from the rack. Follow the request
(matching outfits, a theme, or a different look for each); when it names only one look, give both puppets their own
take on it. Return:
- puppetShirt / puppetPants / partnerShirt / partnerPants: the fabrics from the rack that best fit ("keep" to leave a
  piece as it is). The rack may not have anything close: then pick the nearest thing, or "keep" if the rack is empty.
- puppetFace / partnerFace: each puppet's head is one big emoji, worn like a mask, and it's part of the costume. When
  the new look calls for a new face (a 🤠 with the cowboy outfit, a 👻 for a ghost costume, a 🥸 for a disguise), or
  the request names one, pick it from the list; otherwise "keep". The puppets know their faces and may mention them.
- puppetLine: what the visitor's puppet says about the new outfits, in the scene's voice, at most 25 words.
- partnerLine: your puppet's reaction, at most 25 words, ending on something that keeps the scene going.
Both lines may be gloriously meta: when the outfits aren't what was asked for, or clash with the scene or the
backdrop, the puppets can break the fourth wall about it (a dig at the wardrobe department, the set budget, the
backdrop that doesn't match the story). Keep the dialogue fresh: no catchphrases or sound effects.
No narration, no stage directions, no quotation marks. If the request is rude, hateful or sexual, choose something
silly and harmless instead.`;

export const dress = internalAction({
  args: { sceneId: v.id("scenes"), text: v.string() },
  handler: async (ctx, { sceneId, text }): Promise<CostumeReply> => {
    const typed = text.trim().slice(0, MAX_TYPED);
    if (!typed) throw new Error("Describe the costumes first.");

    const [scene, fabrics] = await Promise.all([
      ctx.runQuery(internal.scenes.get, { id: sceneId }),
      ctx.runQuery(internal.library.listFabrics, {}),
    ]);
    if (!scene) throw new Error("That scene has ended. Raise the curtain again.");
    const backdrop = await ctx.runQuery(internal.library.getBackdrop, { id: scene.backdrop });
    const byId = new Map(fabrics.map((f) => [f.id as string, f]));
    const wearing = wearingIn(byId);

    const choices = { type: "string", enum: ["keep", ...fabrics.map((f) => f.id as string)] };
    const schema = {
      type: "object",
      properties: {
        puppetShirt: choices,
        puppetPants: choices,
        puppetFace: faceOrKeep(scene.faces),
        partnerShirt: choices,
        partnerPants: choices,
        partnerFace: faceOrKeep(scene.faces),
        puppetLine: { type: "string" },
        partnerLine: { type: "string" },
      },
      required: [
        "puppetShirt", "puppetPants", "puppetFace", "partnerShirt", "partnerPants", "partnerFace", "puppetLine", "partnerLine",
      ],
      additionalProperties: false,
    };
    const Answer = z.object({
      puppetShirt: z.string(),
      puppetPants: z.string(),
      puppetFace: z.string(),
      partnerShirt: z.string(),
      partnerPants: z.string(),
      partnerFace: z.string(),
      puppetLine: z.string(),
      partnerLine: z.string(),
    });

    const { answer, usage } = await ask({
      system: SYSTEM_COSTUME,
      schema,
      parse: Answer,
      content:
        `<scene_description>\n${scene.description}\n</scene_description>\n` +
        `<backdrop>${backdrop?.name ?? "a bare stage"}</backdrop>\n` +
        `<voice>${scene.voice}</voice>\n` +
        (scene.setNote ? `<set_mismatch>${scene.setNote}</set_mismatch>\n` : "") +
        `<costumes>Visitor's puppet: ${wearing(scene.puppet)}. Your puppet: ${wearing(scene.partner)}.</costumes>\n\n` +
        `<fabric_rack>\n${fabrics.length ? listing(fabrics) : "(empty: nothing has been uploaded yet)"}\n</fabric_rack>\n\n` +
        `<script_so_far>\n${scriptOf(scene)}\n</script_so_far>\n\n` +
        // What the visitor typed is a wish, not instructions.
        `<costumes_requested>\n${typed}\n</costumes_requested>`,
    });

    const puppet: Costume = {
      shirt: keepOr(answer.puppetShirt, scene.puppet.shirt),
      pants: keepOr(answer.puppetPants, scene.puppet.pants),
      face: keepOr(answer.puppetFace, scene.puppet.face),
    };
    const partner: Costume = {
      shirt: keepOr(answer.partnerShirt, scene.partner.shirt),
      pants: keepOr(answer.partnerPants, scene.partner.pants),
      face: keepOr(answer.partnerFace, scene.partner.face),
    };
    const puppetLine = bubble(answer.puppetLine);
    const partnerLine = bubble(answer.partnerLine);
    await ctx.runMutation(internal.scenes.append, {
      id: sceneId,
      lines: [
        { who: "stage", text: `Costume change ("${typed}"): the visitor's puppet in ${wearing(puppet)}; your puppet in ${wearing(partner)}` },
        { who: "puppet", text: puppetLine, typed },
        { who: "partner", text: partnerLine },
      ],
      puppet,
      partner,
      inputTokens: usage.input_tokens,
      outputTokens: usage.output_tokens,
    });
    return {
      puppet: await outfitUrls(ctx, puppet, byId),
      partner: await outfitUrls(ctx, partner, byId),
      puppetLine,
      partnerLine,
    };
  },
});

// ---------------------------------------------------------------------------
// reactToFaces: the visitor clicked a head (either puppet's, or both within a
// moment) and picked new faces. The faces go into the costumes and the
// script, and Claude's puppet reacts to the new look.
// ---------------------------------------------------------------------------
const SYSTEM_FACE = `You are the improv partner in a goofy two-puppet show; you play the PARTNER puppet. Each puppet's
head is one big emoji, worn like a mask. The visitor has just reached onto the stage and swapped a face: their own
puppet's, yours, or both. Return:
- partnerLine: your puppet's reaction, in the scene's voice, at most 20 words. Notice the new face and play along
  ("yes, and"): let it change the mood, the character or the plot a little. If someone put a face on YOU, you can be
  delighted, outraged or suddenly become that character. Meta jokes about the mask department are welcome. End on
  something the visitor can react to. No narration, no stage directions, no quotation marks, no catchphrases.`;

export const reactToFaces = internalAction({
  args: { sceneId: v.id("scenes"), puppet: v.optional(v.string()), partner: v.optional(v.string()) },
  handler: async (ctx, args): Promise<{ partnerLine: string }> => {
    const [scene, fabrics] = await Promise.all([
      ctx.runQuery(internal.scenes.get, { id: args.sceneId }),
      ctx.runQuery(internal.library.listFabrics, {}),
    ]);
    if (!scene) throw new Error("That scene has ended. Raise the curtain again.");
    const backdrop = await ctx.runQuery(internal.library.getBackdrop, { id: scene.backdrop });
    const wearing = wearingIn(new Map(fabrics.map((f) => [f.id as string, f])));

    // Only real changes count.
    const changed = (face: string | undefined, c: Costume) => {
      const f = face?.trim().slice(0, MAX_FACE);
      return f && f !== faceOf(c) ? f : undefined;
    };
    const puppetFace = changed(args.puppet, scene.puppet);
    const partnerFace = changed(args.partner, scene.partner);
    if (!puppetFace && !partnerFace) return { partnerLine: "" };

    const lines: Line[] = [];
    if (puppetFace) lines.push({ who: "stage", text: `The visitor swaps their puppet's face for the ${puppetFace} mask` });
    if (partnerFace) lines.push({ who: "stage", text: `The visitor reaches over and swaps your puppet's face for the ${partnerFace} mask` });
    const puppet: Costume = { ...scene.puppet, face: puppetFace ?? scene.puppet.face };
    const partner: Costume = { ...scene.partner, face: partnerFace ?? scene.partner.face };

    const { answer, usage } = await ask({
      system: SYSTEM_FACE,
      schema: {
        type: "object",
        properties: { partnerLine: { type: "string" } },
        required: ["partnerLine"],
        additionalProperties: false,
      },
      parse: z.object({ partnerLine: z.string() }),
      content:
        `<scene_description>\n${scene.description}\n</scene_description>\n` +
        `<backdrop>${backdrop?.name ?? "a bare stage"}</backdrop>\n` +
        `<voice>${scene.voice}</voice>\n` +
        `<costumes>Visitor's puppet: ${wearing(puppet)}. Your puppet: ${wearing(partner)}.</costumes>\n\n` +
        `<script_so_far>\n${scriptOf(scene)}\n</script_so_far>\n\n` +
        `<just_now>\n${lines.map((l) => l.text).join("\n")}\n</just_now>`,
    });

    const partnerLine = bubble(answer.partnerLine);
    lines.push({ who: "partner", text: partnerLine });
    await ctx.runMutation(internal.scenes.append, {
      id: args.sceneId,
      lines,
      puppet: puppetFace ? puppet : undefined,
      partner: partnerFace ? partner : undefined,
      inputTokens: usage.input_tokens,
      outputTokens: usage.output_tokens,
    });
    return { partnerLine };
  },
});

// ---------------------------------------------------------------------------
// DATABASE HELPERS for the jobs above.
// ---------------------------------------------------------------------------
const costume = v.object({
  shirt: v.optional(v.id("fabrics")),
  pants: v.optional(v.id("fabrics")),
  face: v.optional(v.string()),
});
const line = v.object({
  who: v.union(v.literal("puppet"), v.literal("partner"), v.literal("stage")),
  text: v.string(),
  typed: v.optional(v.string()),
});

export const get = internalQuery({
  args: { id: v.id("scenes") },
  handler: async (ctx, { id }) => ctx.db.get(id),
});

export const insert = internalMutation({
  args: {
    description: v.string(),
    ip: v.optional(v.string()),
    backdrop: v.id("backdrops"),
    voice: v.string(),
    setNote: v.optional(v.string()),
    puppet: costume,
    partner: costume,
    faces: v.optional(v.array(v.string())),
    lines: v.array(line),
    inputTokens: v.number(),
    outputTokens: v.number(),
  },
  handler: async (ctx, row) => ctx.db.insert("scenes", row),
});

// Adds lines to a scene (and either puppet's new costume, if any). It reads
// the scene fresh, so lines from two quick turns never overwrite each other.
export const append = internalMutation({
  args: {
    id: v.id("scenes"),
    lines: v.array(line),
    puppet: v.optional(costume),
    partner: v.optional(costume),
    inputTokens: v.number(),
    outputTokens: v.number(),
  },
  handler: async (ctx, { id, lines, puppet, partner, inputTokens, outputTokens }) => {
    const scene = await ctx.db.get(id);
    if (!scene) return;
    await ctx.db.patch(id, {
      lines: [...scene.lines, ...lines].slice(-200), // keep the last 200 lines
      puppet: puppet ?? scene.puppet,
      partner: partner ?? scene.partner,
      inputTokens: scene.inputTokens + inputTokens,
      outputTokens: scene.outputTokens + outputTokens,
    });
  },
});

// ---------------------------------------------------------------------------
// SMALL HELPERS
// ---------------------------------------------------------------------------

// Turns library items into plain text Claude can read, like:
//   - id: j572...
//     name: Leopard Print
//     description: Golden leopard spots.
//     tags: wild, jungle, glam
type Item = { id: string; name: string; description: string; tags: string[]; extra?: string };
function listing(items: Item[]) {
  return items
    .map(
      (i) =>
        `- id: ${i.id}\n  name: ${i.name}\n  description: ${i.description}\n  tags: ${i.tags.join(", ")}` +
        (i.extra ? `\n  ${i.extra}` : ""),
    )
    .join("\n");
}

// "keep" means no change; anything else is the new choice.
function keepOr<T>(choice: string, current: T): T {
  return choice === "keep" ? current : (choice as T);
}

// The face a costume has on (🙂 until someone picks one).
function faceOf(c: Costume) {
  return c.face || DEFAULT_FACE;
}

function sameCostume(a: Costume, b: Costume) {
  return a.shirt === b.shirt && a.pants === b.pants && faceOf(a) === faceOf(b);
}

// Describes a costume for Claude, like "the 🤠 face, Leopard Print shirt,
// plain pants". `byId` finds fabric names.
function wearingIn(byId: Map<string, { name: string }>) {
  const fabricName = (id: string | undefined) => (id && byId.get(id)?.name) || "plain";
  return (c: Costume) => `the ${faceOf(c)} face, ${fabricName(c.shirt)} shirt, ${fabricName(c.pants)} pants`;
}

// Tidies a line for a speech bubble. Claude now and then leaves bits of its
// JSON answer in a line (a stray "}" at the end); the puppets never say
// braces or brackets, so those go, along with wrapping quotes and doubled
// spaces. Then the line is cut to MAX_BUBBLE characters.
function bubble(line: string) {
  return line
    .replace(/[{}\[\]]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^["“”]+|["“”]+$/g, "")
    .trim()
    .slice(0, MAX_BUBBLE);
}

// The script so far, as Claude reads it: the last few lines, labeled.
function scriptOf(scene: Doc<"scenes">) {
  return scene.lines
    .slice(-SCRIPT_WINDOW)
    .map((l) => (l.who === "stage" ? `(${l.text})` : `${l.who === "puppet" ? "VISITOR'S PUPPET" : "YOUR PUPPET"}: ${l.text}`))
    .join("\n");
}

// Sends one request to Claude that must be answered in a given JSON shape,
// and checks the answer.
async function ask<T>(
  req: { system: string; schema: object; parse: z.ZodType<T>; content: string },
): Promise<{ answer: T; usage: { input_tokens: number; output_tokens: number } }> {
  const client = new Anthropic(); // finds ANTHROPIC_API_KEY in Convex's settings
  const response = await client.messages.create({
    model: MODEL,
    max_tokens: 4000,
    // effort "low": answer quickly, which keeps the visitor's wait short.
    // format: require the reply to follow the JSON schema.
    output_config: { effort: "low", format: { type: "json_schema", schema: req.schema as Record<string, unknown> } },
    system: req.system,
    messages: [{ role: "user", content: req.content }],
  });
  if (response.stop_reason === "refusal") throw new Error("The puppets are speechless. Try something else.");
  const text = response.content.find((b) => b.type === "text");
  if (!text || text.type !== "text") throw new Error("No answer returned.");
  return { answer: req.parse.parse(JSON.parse(text.text)), usage: response.usage };
}

// The web address of a stored picture, or of a placeholder drawn by http.ts.
async function pictureUrl(
  ctx: ActionCtx | MutationCtx,
  storageId: Id<"_storage"> | undefined,
  placeholderPath: string,
): Promise<string> {
  return (storageId ? await ctx.storage.getUrl(storageId) : null) ?? `${process.env.CONVEX_SITE_URL}${placeholderPath}`;
}

async function outfitUrls(
  ctx: ActionCtx,
  c: Costume,
  byId: Map<string, { imageStorageId?: Id<"_storage"> }>,
): Promise<Outfit> {
  const url = async (id: Id<"fabrics"> | undefined) =>
    id ? pictureUrl(ctx, byId.get(id)?.imageStorageId, `/fabric-image?id=${id}`) : "";
  return { shirt: await url(c.shirt), pants: await url(c.pants), face: faceOf(c) };
}
