/**
 * Stores champion portraits and the Rift map with the site, so nothing is loaded from elsewhere while people use it.
 *
 * They come from Data Dragon, the image service Riot offers to outside developers, and stay out of Git. Without them
 * the app asks Data Dragon from the visitor's browser and falls back to names. Needs no packages:
 *
 *     npm run portraits
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";

const CDN = process.env.DDRAGON ?? "https://ddragon.leagueoflegends.com";
const web = new URL("../public/", import.meta.url);

async function get(path) {
  const r = await fetch(`${CDN}/${path}`);
  if (!r.ok) throw new Error(`${path}: ${r.status}`);
  return Buffer.from(await r.arrayBuffer());
}

const { champs } = JSON.parse(await readFile(new URL("data/drafts.json", web), "utf8"));
const [version] = JSON.parse(await get("api/versions.json"));
await mkdir(new URL("img/champ/", web), { recursive: true });

const missing = [];
const todo = champs.map(([, key]) => key);
const total = todo.length;
const worker = async () => {
  for (let key = todo.pop(); key; key = todo.pop())
    try {
      await writeFile(new URL(`img/champ/${key}.png`, web), await get(`cdn/${version}/img/champion/${key}.png`));
    } catch (e) {
      missing.push(e.message);
    }
};
await Promise.all(Array.from({ length: 8 }, worker));
await writeFile(new URL("img/rift.png", web), await get(`cdn/${version}/img/map/map11.png`));

if (missing.length) {
  console.error(`Missing portraits:\n  ${missing.join("\n  ")}`);
  process.exitCode = 1;
}
// The app looks for this file to know that it has pictures of its own.
await writeFile(new URL("img/index.json", web), JSON.stringify({ version, champ: total - missing.length }));
console.log(`${total - missing.length} of ${total} portraits and the map, Data Dragon ${version}`);
