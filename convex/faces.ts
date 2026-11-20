// ============================================================================
// faces.ts: the emoji masks the puppets wear as faces.
//
// Each puppet's head (EmojiHead in Framer) is one big emoji. The list of
// faces lives in ONE place, the Emoji Head in Framer (EmojiHead.tsx's
// built-in faces plus its More Faces prop). Framer sends that list with each
// new scene; `cleanFaces` tidies it and scenes.ts saves it on the scene, so
// Claude chooses only faces the picker has.
// ============================================================================

// The face each puppet wears until someone picks another.
export const DEFAULT_FACE = "🙂";

// An emoji is a few characters at most (skin tones and ZWJ sequences make
// some longer); anything longer than this isn't a face.
export const MAX_FACE = 16;
const MAX_FACES = 500;

// Takes what Framer sent as the face list and returns a tidy one: only short
// bits of text, no blanks, no repeats, at most 500. Undefined if there's none.
export function cleanFaces(sent: unknown): string[] | undefined {
  if (!Array.isArray(sent)) return undefined;
  const faces = sent
    .filter((f): f is string => typeof f === "string")
    .map((f) => f.trim())
    .filter((f) => f && f.length <= MAX_FACE);
  const unique = [...new Set(faces)].slice(0, MAX_FACES);
  return unique.length ? unique : undefined;
}
