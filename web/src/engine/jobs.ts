/**
 * What a champion brings, in the words pros use in champ select: "we need AP", "any engage supports left?".
 * Hand labels, like the damage types: only the jobs a champion is normally drafted for.
 */
import type { Champ } from "./log";

export type Job = "engage" | "tank" | "enchanter" | "poke" | "ap" | "ad";

export const JOBS: { id: Job; text: string }[] = [
  { id: "engage", text: "Engage" },
  { id: "tank", text: "Tank" },
  { id: "enchanter", text: "Enchanter" },
  { id: "poke", text: "Poke" },
  { id: "ap", text: "AP" },
  { id: "ad", text: "AD" },
];

const list = (names: string) => new Set(names.split(",").map((n) => n.trim()));

const ENGAGE = list(
  "Alistar, Amumu, Annie, Ashe, Blitzcrank, Camille, Diana, Fiddlesticks, Galio, Gnar, Gragas, Hecarim, Jarvan IV, K'Sante, Kennen, Kled, Leona, Lissandra, Malphite, Maokai, Nautilus, Neeko, Nocturne, Nunu & Willump, Ornn, Pantheon, Poppy, Pyke, Rakan, Rammus, Rell, Sejuani, Sett, Shen, Sion, Skarner, Thresh, Vi, Volibear, Wukong, Xin Zhao, Zac",
);
const TANK = list(
  "Alistar, Amumu, Blitzcrank, Braum, Cho'Gath, Dr. Mundo, Galio, Gragas, K'Sante, Leona, Malphite, Maokai, Nautilus, Nunu & Willump, Ornn, Poppy, Rammus, Rell, Sejuani, Shen, Singed, Sion, Skarner, Tahm Kench, Taric, Trundle, Udyr, Volibear, Zac",
);
const ENCHANTER = list(
  "Bard, Braum, Ivern, Janna, Karma, Lulu, Milio, Nami, Renata Glasc, Seraphine, Sona, Soraka, Tahm Kench, Taric, Yuumi, Zilean",
);
const POKE = list(
  "Ashe, Caitlyn, Corki, Ezreal, Hwei, Jayce, Jhin, Karma, Lux, Mel, Nidalee, Seraphine, Smolder, Varus, Vel'Koz, Xerath, Ziggs, Zoe, Zyra",
);

export function has(c: Champ, job: Job): boolean {
  switch (job) {
    case "engage":
      return ENGAGE.has(c.name);
    case "tank":
      return TANK.has(c.name);
    case "enchanter":
      return ENCHANTER.has(c.name);
    case "poke":
      return POKE.has(c.name);
    case "ap":
      return c.phys < 0.5;
    case "ad":
      return c.phys >= 0.5;
  }
}
