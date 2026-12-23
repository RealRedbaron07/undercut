/**
 * Where pictures come from. `make portraits` stores them with the site; without that, the visitor's browser asks Riot's
 * own Data Dragon CDN. If neither answers, champions show as names and the map as our own drawing.
 */
const CDN = "https://ddragon.leagueoflegends.com";
/** Versions to try, newest first. The newest is looked up at start; the others are long published. */
let versions = ["16.1.1", "15.1.1"];
let own = false;

export async function findArt(): Promise<void> {
  try {
    const mine = await fetch("./img/index.json");
    if (mine.ok && (await mine.json()).champ) {
      own = true;
      return;
    }
  } catch {
    /* not stored with the site */
  }
  try {
    const list: string[] = await (
      await fetch(`${CDN}/api/versions.json`, { signal: AbortSignal.timeout(2500) })
    ).json();
    versions = [...new Set([list[0], ...versions])];
  } catch {
    /* offline, or the CDN is blocked */
  }
}

export const portraits = (key: string): string[] => [
  ...(own ? [`./img/champ/${key}.png`] : []),
  ...versions.map((v) => `${CDN}/cdn/${v}/img/champion/${key}.png`),
];
export const maps = (): string[] => [
  ...(own ? ["./img/rift.png"] : []),
  ...versions.map((v) => `${CDN}/cdn/${v}/img/map/map11.png`),
];
