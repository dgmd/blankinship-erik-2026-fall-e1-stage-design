# Stage Design – Puppets

Built by [jedierikb](https://github.com/jedierikb).

A toy theater with two puppets. A visitor describes a scene and the curtain rises on it. Whatever the
visitor types, their puppet (left) says, restyled by Claude to suit the scene. Claude plays the other puppet
(right) and answers improv-style. Visitors can change the costumes, the scene and the puppets' emoji faces, and
upload pictures Backstage that become new backdrops and fabrics.

## How it fits together

```
 Visitor's browser ──► Framer site ──► Convex backend ──► Claude API
                       (the stage)     (convex/)          (claude-sonnet-5-5)
                                         │
                                         └─ database + picture storage
```

| Part | Where it lives | In this repo? |
|---|---|---|
| Backend: database, web routes, Claude prompts | Convex | Yes, all of it: `convex/` |
| Framer code files (4) | Framer project | Yes, a copy: `framer/code/` |
| Framer canvas: components, variants, interactions, styles, pages | Framer project only | **No.** Described in [`framer/README.md`](framer/README.md) |
| Library: uploaded pictures and their descriptions | Convex database and file storage | **No.** See [Back up the library](#back-up-the-library) |
| `ANTHROPIC_API_KEY` | Convex environment variable | **No.** Never commit it |

**There is no running backend to connect to.** The original is paused, and its address is left out on purpose. To run
the project, make your own copy with the steps below. `YOUR-DEPLOYMENT` stands for the name Convex gives that copy.

### Files

| Path | What it does |
|---|---|
| `convex/schema.ts` | Database tables: `backdrops`, `fabrics`, `scenes` |
| `convex/http.ts` | The web routes the Framer site calls |
| `convex/scenes.ts` | Claude stages scenes, restyles lines, plays the partner, changes costumes, reacts to faces |
| `convex/backstage.ts` | Processes an upload: resizes it and has Claude name and describe it |
| `convex/library.ts` | Reads and fills the library; maintenance commands |
| `convex/faces.ts` | Tidies the list of emoji faces sent by Framer |
| `convex/_generated/` | Written by Convex. Don't edit |
| `framer/code/` | Copies of Framer's code files |
| `framer/assets/` | Curtain fabric and old placeholder art |
| `scripts/framer-theme.mjs` | Fills the backend address into `Theme.tsx` for pasting into Framer |
| `.env.example` | The settings `.env.local` needs |
| `framer/README.md` | How every Framer component, variant and override is wired |

## Recreate the project

You need:

- Node.js and npm (built with Node 22)
- a [Convex](https://convex.dev) account
- a [Claude API key](https://platform.claude.com) with credit on it
- a [Framer](https://framer.com) account with access to the **Stage Design – Puppets** project, or time to rebuild it
- a library backup zip, if you want the existing pictures

### 1. Get the code

```sh
git clone https://github.com/dgmd/blankinship-erik-2026-fall-e1-stage-design.git
cd blankinship-erik-2026-fall-e1-stage-design
npm ci
```

### 2. Connect it to Convex

Use your own team's slug and a project name that isn't taken:

```sh
npx convex dev --once --configure new --team YOUR_TEAM --project YOUR_PROJECT_NAME
```

This logs you in if needed, uploads the functions and writes `.env.local`, which git ignores. Your backend
address is `CONVEX_SITE_URL` in that file. It ends in `.convex.site`, **not** `.convex.cloud`.

### 3. Add the Claude API key

In the Convex dashboard, open the deployment, then **Settings → Environment Variables**, and add
`ANTHROPIC_API_KEY`. It's the only variable you have to set; Convex provides `CONVEX_SITE_URL` to the code itself.

### 4. Fill the library

A new library is empty, and the curtain won't rise until there is at least one backdrop. Either:

- restore a backup (see [Back up the library](#back-up-the-library)), or
- upload pictures on the Backstage page after step 5. PNG or JPEG, 2 MB at most. Each upload becomes both a
  backdrop and a fabric.

### 5. Set up the Framer site

**If you can open the Framer project:** duplicate it in Framer to make a copy. The components,
pages, styles and code files come with it.

**If the Framer project is gone:** rebuild the canvas by hand from [`framer/README.md`](framer/README.md), then
create four code files in Framer's Code panel with the same names as those in `framer/code/`, paste in their
contents, and apply the overrides in that README's table. The colors in `Theme.tsx` point at Color Styles by id
(`--token-…`). New styles get new ids, so update them; until you do, the fallback colors are used.

### 6. Point Framer at your backend

The backend address is set in **two** places, and both must change:

1. `Theme.tsx`: Framer can't read `.env` files, so this command fills in the address from `.env.local` and copies
   the finished file (on a Mac). Paste it over `Theme.tsx` in Framer:

   ```sh
   npm run --silent framer:theme | pbcopy
   ```

2. The Backstage page: select the Upload Form and set its **Send To** webhook to
   `https://YOUR-DEPLOYMENT.convex.site/backstage/add`

If you miss the second one, uploads never reach your library.

### 7. Check that it works

```sh
curl https://YOUR-DEPLOYMENT.convex.site/status
# {"backdrops":3,"fabrics":3,"ready":true}
```

`ready` must be `true`. This next one tests the Claude key too, and costs a small amount of API credit:

```sh
curl -X POST https://YOUR-DEPLOYMENT.convex.site/pick \
  -H 'Content-Type: application/json' -d '{"text":"a heist at the beach"}'
```

You should get back a `sceneId`, a `backdrop` and a `partnerLine`. Then, in Framer's Preview: raise the curtain, say
a line, change costumes, change the scene, click a puppet's head, lower the curtain, and upload a picture Backstage.

## Host it on the course site

Framer hosts the page and Convex hosts the backend. The course site links to the Framer page or embeds it; there
are no built files to copy onto the course site.

### Before you share the link

**Nothing is protected yet.** Keeping the address out of this repo does not hide it: the published page has to call
it, so any visitor can see it in their browser's developer tools. Anyone who has it can:

- upload pictures to the library (`/backstage/upload-url`, `/backstage/add`)
- run Claude on your API key (`/pick`, `/say`, `/costume`, `/face`, and each upload)

Before sharing it widely, add a password check to the Backstage routes and rate limiting to the Claude routes
(both in `convex/http.ts`), and set a spend limit in the Claude Console. The `scenes` table also stores each
visitor's IP address and everything they type, so tell visitors or stop saving it (`ip` in `convex/http.ts`).

### Choose which backend the site uses

- **Simplest:** use the dev deployment you made in step 2. Any `npx convex dev` you run
  changes the live site straight away.
- **Safer for a public site:** use the project's separate production deployment. It starts empty:

  1. `npx convex deploy` uploads the functions and prints the production address.
  2. Add `ANTHROPIC_API_KEY` to the **production** deployment in the dashboard.
  3. Copy the library over: `npx convex import --prod backups/FILE.zip`
  4. Change both Framer addresses (step 6 above) to the production `.convex.site` address.

### Publish and add it to the course site

1. In Framer, click **Publish**. Use the free Framer address or connect a custom domain in the site settings.
2. Open the published address in a private window and repeat the checks in step 7.
3. Add it to the course site, as a link:

   ```html
   <a href="https://YOUR-SITE.framer.website">Stage Design – Puppets</a>
   ```

   or embedded in a page:

   ```html
   <iframe src="https://YOUR-SITE.framer.website" title="Stage Design – Puppets"
           style="width:100%; height:90vh; border:0"></iframe>
   ```

   The stage fills the height of its window, so give the iframe a real height. Test the embed on the course site
   itself; if it stays blank, use the link.

The backend accepts requests from any website (`CORS` in `convex/http.ts`), so a new domain needs no backend change.

## Back up the library

The uploaded pictures exist only in Convex, so git does not save them. To save everything:

```sh
mkdir -p backups
npx convex export --include-file-storage --path backups/
```

To restore into an **empty** deployment (add `--prod` for production):

```sh
npx convex import backups/FILE.zip
```

`backups/` is ignored by git on purpose: a backup includes visitors' IP addresses and what they typed. Keep the
zip somewhere safe outside the repo, such as a private drive.

## Pause it when the project is over

In the Convex dashboard, open the deployment, then **Settings**, and pause it. While it's paused, every function call
returns an error, so the stage stops working and nobody can upload pictures or spend your Claude credit. Nothing is
deleted. Resume it from the same page. Take a backup first, and consider unpublishing the Framer site too.

## Day-to-day work

| Command | What it does |
|---|---|
| `npx convex dev` | Uploads backend changes as you save. The site uses this deployment, so changes are live |
| `npx tsc --noEmit -p convex` | Checks the backend for type errors |
| `npx convex logs` | Shows live logs, including failed uploads |
| `npx convex data backdrops` | Lists rows in a table |
| `npx convex run library:wipe` | **Deletes every row and every picture. Can't be undone** |

Framer is the source of truth for the front end. After changing a code file there, copy it into `framer/code/` and
commit it. For `Theme.tsx`, put `https://YOUR-DEPLOYMENT.convex.site` back as the
address before committing.

To switch Claude models, change `MODEL` in both
`convex/scenes.ts` and `convex/backstage.ts`.

### Backend routes

All `POST` routes take JSON, except that `/backstage/add` also accepts a regular web form.

| Route | Send | Get back |
|---|---|---|
| `GET /status` | | `{ ready, backdrops, fabrics }` |
| `POST /pick` | `{ text, sceneId?, faces? }` | A new scene: `{ sceneId, backdrop, puppet, partner, partnerLine }` |
| `POST /say` | `{ sceneId, text }` | `{ puppetLine, partnerLine, puppet?, partner? }` |
| `POST /costume` | `{ sceneId, text }` | `{ puppet, partner, puppetLine, partnerLine }` |
| `POST /face` | `{ sceneId, puppet?, partner? }` | `{ partnerLine }` |
| `POST /backstage/upload-url` | | `{ uploadUrl }`, a one-time upload address |
| `POST /backstage/add` | `{ Image: storageId }` | `{ ok: true }`; processing continues in the background |
| `GET /backdrop-image?id=`, `GET /fabric-image?id=` | | Placeholder art (SVG) |

## Troubleshooting

| Problem | Likely cause |
|---|---|
| Every request returns an error | The deployment may be paused. Check its Settings page in the Convex dashboard |
| The Backstage button glows and the curtain stays shut | The library is empty, or `BACKEND` in `Theme.tsx` is wrong. Check `/status` |
| The partner's bubble shows an error about authentication or an API key | `ANTHROPIC_API_KEY` is missing or wrong on that deployment |
| An upload succeeds but never appears | Run `npx convex logs` and look for `[backstage] upload failed`. Also check the form's **Send To** address |
| Framer Preview shows old behavior | Reload the whole Framer editor page |
