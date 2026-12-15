export const symbolStudy = {
  title: "Crossing Lines study",
  symbols: ["Cherry", "Lemon", "Plum", "Bell", "Star", "Diamond"],
  weight: 10,
  grid: { columns: 3, rows: 2 },
  paths: [
    [1, 0, 0],
    [1, 1, 1],
  ],
  cherryAward: 24,
  otherAward: 20,
  seed: 48_291,
  budget: 100,
  pool: 20,
  rtp: 330,
  hits: 30,
  missing: 3,
  limitingPayout: "12×",
  swap: { retainedSeed: 48_297, replacementSeed: 48_374 },
  swapPayout: "10×",
  trial: 2,
  trialCherryWeight: 11,
  sourceEstimate: "334",
  variantEstimate: "265",
  retained: 17,
  sharedAfterSwap: 16,
  pausedDraw: 18,
} as const;

export const anyPaysStudy = {
  starter: { columns: 5, rows: 3 },
  larger: { columns: 6, rows: 5 },
} as const;
