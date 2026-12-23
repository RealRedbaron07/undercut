/**
 * What a champion is for, by Riot's own classes, and what kind of damage it does, as measured in pro games.
 * Both come from pipeline/champions.csv; nothing here is our opinion.
 */
import type { Champ } from "./log";

export type Job = "tank" | "diver" | "catcher" | "enchanter" | "artillery" | "ap" | "ad";

export const JOBS: { id: Job; text: string; what: string }[] = [
  { id: "tank", text: "Tank", what: "Riot's Vanguards and Wardens" },
  { id: "diver", text: "Diver", what: "Riot's class for fighters who jump the back line" },
  { id: "catcher", text: "Catcher", what: "Riot's class for champions who land the lockdown" },
  { id: "enchanter", text: "Enchanter", what: "Riot's class for healing, shielding and buffs" },
  { id: "artillery", text: "Artillery", what: "Riot's class for poke from far away" },
  { id: "ap", text: "AP", what: "At least 40% magic damage in pro games" },
  { id: "ad", text: "AD", what: "At least 40% physical damage in pro games" },
];

/** A champion who does a good part of both kinds of damage counts for both. */
const A_GOOD_PART = 0.4;

export function has(c: Champ, job: Job): boolean {
  const is = (...names: string[]) => names.some((name) => c.classes?.includes(name));
  switch (job) {
    case "tank":
      return is("Vanguard", "Warden");
    case "diver":
      return is("Diver");
    case "catcher":
      return is("Catcher");
    case "enchanter":
      return is("Enchanter");
    case "artillery":
      return is("Artillery");
    case "ap":
      return 1 - c.phys >= A_GOOD_PART;
    case "ad":
      return c.phys >= A_GOOD_PART;
  }
}
