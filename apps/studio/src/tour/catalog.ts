import { checksCard, conceptSections, fixedExample } from "./fixed-cards";
import { keepingCards } from "./keeping/KeepingScene";
import { reelCards } from "./reels/cards";
import { symbolCards } from "./symbols/cards";

export const sections = [
  { id: "what-is-emotiona", ...conceptSections[0] },
  { id: "how-it-works", ...conceptSections[1] },
  { id: "fixed-payouts", label: "Fixed Payouts", cards: fixedExample },
  { id: "symbols", label: "Symbols", cards: symbolCards },
  { id: "reel-strips", label: "Reel Strips", cards: reelCards },
  {
    id: "check-keep-share",
    label: "Check, keep and share",
    cards: [checksCard, ...keepingCards],
  },
] as const;

export type TourLaunch = "full" | (typeof sections)[number]["id"];
export type CardId = (typeof sections)[number]["cards"][number]["id"];
