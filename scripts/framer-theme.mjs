// Prints framer/code/Theme.tsx with the real backend address filled in, ready
// to paste into Framer. The address comes from CONVEX_SITE_URL in .env.local,
// which git ignores, so it never ends up in this repo.
//
//   npm run --silent framer:theme            print it
//   npm run --silent framer:theme | pbcopy   copy it (Mac)
import { readFileSync } from "node:fs";

const PLACEHOLDER = "https://YOUR-DEPLOYMENT.convex.site";
const root = new URL("../", import.meta.url);

try {
  process.loadEnvFile(new URL(".env.local", root));
} catch {
  // No .env.local: the check below explains what to do.
}
const address = process.env.CONVEX_SITE_URL?.replace(/\/+$/, "");
if (!address) {
  console.error("CONVEX_SITE_URL is not set. Run `npx convex dev --once`, or copy .env.example to .env.local and fill it in.");
  process.exit(1);
}

const theme = readFileSync(new URL("framer/code/Theme.tsx", root), "utf8");
if (!theme.includes(PLACEHOLDER)) {
  console.error(`framer/code/Theme.tsx should contain ${PLACEHOLDER}. Put it back before committing.`);
  process.exit(1);
}
process.stdout.write(theme.replaceAll(PLACEHOLDER, address));
