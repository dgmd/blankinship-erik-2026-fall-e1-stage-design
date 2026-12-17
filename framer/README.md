# The Framer side

How the Framer project **Stage Design – Puppets** is built.

Framer is the source of truth. The canvas (frames, components, variants, interactions) lives only in
Framer and its version history; this folder keeps copies of the four code files and documents how the
native components are wired. The backend is in `../convex/`.

## The show

Two puppets on a toy stage. The visitor types in the **Control Panel** under the stage; their puppet
(left) says it, restyled by Claude to suit the scene (a heist on Miami Beach sounds different from a
soap opera under the bed). Claude plays the other puppet (right) and answers improv-style. Backdrops and
fabrics come only from Backstage uploads; the curtain stays shut until there's at least one backdrop.

## Contents

| Path | Framer file | Kind |
|---|---|---|
| `code/StageData.tsx` | Code › StageData.tsx | The overrides that talk to the backend |
| `code/ImagePicker.tsx` | Code › ImagePicker.tsx | Backstage's picture field, plus the `withUploadReady` override |
| `code/EmojiHead.tsx` | Code › EmojiHead.tsx | The puppets' emoji heads and their face picker |
| `code/Theme.tsx` | Code › Theme.tsx | What the code files share: the backend address, the Color Styles, the switched-off button look |
| `assets/*.svg` | | Curtain fabric and old placeholders |

## Components (all native Framer, on the **Stage Parts** design page)

- **Stage**: the whole show, placed once on Home (100% × 100vh). Set, Curtain Left/Right, Backstage
  Button, and the Control Panel along the bottom. Four variants make the curtain alternate between rising
  and parting:

  | Variant | Curtains | Control Panel | On Curtain Up → | On Curtain Down → |
  |---|---|---|---|---|
  | `Closed` | `Closed` | `Curtain Down` | `Open Up` | — |
  | `Open Up` | `Open` | `Curtain Up` | — | `Closed Again` |
  | `Closed Again` | `Closed` | `Curtain Down` | `Open Parted` | — |
  | `Open Parted` | `Slide Left` / `Slide Right` | `Curtain Up` | — | `Closed` |

- **Control Panel**: one Line field and five **Button** instances. Variant `Curtain Down` shows the curtain button, whose
  Label is the panel's **Curtain Up Label** (the Stage sets *Raise the curtain* in `Closed`, *Part the curtain* in
  `Closed Again`); variant `Curtain Up` shows *Say it*, *Change costume*, *Change scene*, *Lower the curtain*. Events
  **On Curtain Up** / **On Curtain Down** are fired by those two buttons' **Click** → Trigger event.
- **Button**: every button on the stage. Variants `Primary` (gold) and `Secondary` (dark, gold outline), each with
  Hover (grows) and Pressed (shrinks) gesture variants on its **Pill** layer. Props: **Label**, and the **Click**
  event. An instance hands its Click event to overrides under a hidden internal name, so an override can add to a
  click (`onClick`) but can't hold it back. The Raise button therefore sits inside a plain **Curtain Up** frame that
  carries the Click → On Curtain Up interaction and `withCurtainUp`.
- **Set**: variants `Dark` / `Lit` (the Lights layer fades). Proscenium (backdrop), Floor, two
  **Character** instances (Puppet, Partner) and two **Bubble** instances. Props: Proscenium Image,
  Puppet/Partner Shirt, Puppet/Partner Pants, Puppet/Partner Face, Puppet/Partner Line, Puppet/Partner Speaking, Puppet Typed, Puppet Bubble, Subtitle, Subtitle Showing.
- **Character**: a puppet. Shirt and Pants are image props shown as fills on the clothes shapes, so
  an uploaded fabric is masked to the clothes. Also Clothes / Pants Color, **Face** (the emoji its head
  wears) and **Who** (`puppet` or `partner`; the Set sets it). Its head is an **Emoji Head**, bound to Face and Who.
- **Emoji Head** (code component, `code/EmojiHead.tsx`): the puppet's head as one giant emoji. Click it and a
  bubble of faces pops up; pick one to swap. The picker holds all 147 faces from Unicode's emoji list up to
  version 15.1 (honorary ones like 🗿 included), in a scrolling grid. Props: **Emoji** (starting face, 🙂),
  **More Faces** (paste faces in a row to add them to the picker), **Size**, **Who**. Code because the list should grow freely.
  A pick is announced to the page (`emoji-head-pick`), and `StageData.tsx` tells the backend (`/face`).

- **Bubble**: speech bubble. Props: Text, Typed Text. Variants `Line` (the line) and `Typed` (what the visitor
  typed, in italics); the 0.6s tween between them is the crossfade when Claude's version arrives.
- **Subtitle**: a small italic box at the puppets' feet ("Changing costume: “a tuxedo”"). Prop: Text.
- **Curtain Shade**: a dark veil over the curtain area, variants `Off` / `On` (0.8s fade). On while Claude
  stages a scene, so you can see something is happening before the curtain rises.
- **Upload Button**: the Backstage form's submit button. Variants `Default`, `Loading`, `Success`, `Error`, which the
  form switches by itself.
- **Backstage Button**: links to `/backstage`. Variants `Default` and `Nudge` (glowing gold). Shown for a few seconds when someone tries to raise the curtain,
  by clicking or pressing Enter, while the backstage has no backdrop.
- **Curtain**, **Proscenium**: unchanged from before.

## Faces

The puppets wear their emoji faces like masks, as part of the costume. Claude picks both faces when the
curtain rises (Change Scene keeps them), may change them in a Change Costume, and swaps a face mid-scene
when a puppet's mood turns. The visitor can also click either head and pick one: the head changes at once,
and when the clicking stops for 1.2 seconds the new faces go to `/face` together and Claude's puppet reacts
(after any line Claude is still writing). Every prompt tells Claude
what each puppet has on, face included, so the puppets know their faces and can joke about them.

There is one list of faces: `ALL_FACES` in `EmojiHead.tsx` plus each head's More Faces. The heads share it on
the page, `withCurtainUp` / `withChangeScene` send it with `/pick`, and the backend saves it on the scene, so
Claude picks only faces the picker has. To drop a built-in face, delete it from `ALL_FACES`.

## Styles

Colors and text come from styles in the **Assets** panel, not typed-in values: Color Styles under **Stage**
(Ink, Ink Glass, Gold, Gold Line, Linen, Paper, Night) and Text Styles under **Stage** (Button, Button on Dark,
Line, Line Typed, Caption). Change one there and every component follows. The code uses the same Color Styles:
`Theme.tsx` refers to each one by its CSS variable (`var(--token-…)`), so it follows too. Colors that belong to a
single place (the scenery, the puppets' default clothes, the Upload Button's success and error states) stay
where they are.

## Overrides (`StageData.tsx`)

| Override | Layer | What it adds |
|---|---|---|
| `withLine` | Control Panel › Line | Remembers what's typed; locked while Claude works; Enter = Say while the curtain is up, or nudges Backstage while it's down and the backstage is empty |
| `withCurtainUp` | Control Panel › Curtain Up (a frame around a Button) | Dimmed until something is typed (and while Claude stages). Holds Framer's own Click interaction (`props.onTap`) until `/pick` answers, so the curtain rises on a finished set. With no backdrop yet (`/status`) it nudges Backstage instead |
| `withBackstageNudge` | Stage › Backstage Button | Switches it to `Nudge` for 4 seconds |
| `withSay` | Control Panel › Say | Clears the field, shows the typed words in the puppet's bubble (Typed variant), POSTs `/say`, then fades to Claude's version (either puppet may come back with a new face) |
| `withCostume` | Control Panel › Change Costume | Dimmed until the costumes are described. POSTs `/costume`; Claude dresses both puppets from the fabric rack as described, faces too when the look calls for it, and both comment, meta jokes welcome |
| `withChangeScene` | Control Panel › Change Scene | POSTs `/pick` with the current sceneId (puppets keep costumes); lights dip |
| `withCurtainDown` | Control Panel › Curtain Down | Ends the scene |
| `withStaging` | Stage › Set | Fills backdrop, costumes, faces, bubbles (and the puppet Bubble's Typed/Line variant), subtitle; switches Dark/Lit |
| `withCurtainShade` | Stage › Curtain Shade | `On` between clicking Raise and the scene arriving |

The curtain itself only moves through Framer's own interactions; `withCurtainUp` only delays when that interaction fires.
Framer's interaction editor has no keyboard trigger, so Enter-to-say lives in `withLine`.

## Backstage (`/backstage`)

One upload area. The backend decides whether a picture is a **backdrop** (and writes how people talk
there, its "voice") or a **fabric** for the puppets' clothes. No pixelation. The Upload Form's **Send
To** webhook is `https://YOUR-DEPLOYMENT.convex.site/backstage/add`.

**Before publishing:** the backstage doors and `/say` are open to anyone. Add a password for backstage
and some rate limiting first.
