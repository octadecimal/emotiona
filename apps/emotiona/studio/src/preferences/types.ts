export const STUDIO_PREFERENCES_STORAGE_KEY = "emotiona:studio-preferences";
export const STUDIO_PREFERENCES_VERSION = 1 as const;
export const MIN_BASE_STAKE = 0.000_001;
export const MAX_BASE_STAKE = 10_000;

export const SOUND_CATEGORIES = [
  "playtest",
  "generation",
  "optimization",
] as const;
export type SoundCategory = (typeof SOUND_CATEGORIES)[number];

export type SoundCategoryMap = {
  readonly [Category in SoundCategory]: boolean;
};

export interface SoundPreferences {
  readonly enabled: boolean;
  readonly volume: number;
  readonly categories: SoundCategoryMap;
}

export const MOTION_PREFERENCES = ["system", "reduced", "full"] as const;
export type MotionPreference = (typeof MOTION_PREFERENCES)[number];

export const LAYOUT_WIDTH_PREFERENCES = ["wide", "centered"] as const;
export type LayoutWidthPreference = (typeof LAYOUT_WIDTH_PREFERENCES)[number];

export const PAYOUT_UNIT_MODES = ["multiplier", "currency"] as const;
export type PayoutUnitMode = (typeof PAYOUT_UNIT_MODES)[number];

export const CURRENCY_CODES = ["USD", "EUR", "GBP", "JPY"] as const;
export type CurrencyCode = (typeof CURRENCY_CODES)[number];

export const METRIC_PRECISIONS = ["standard", "high"] as const;
export type MetricPrecision = (typeof METRIC_PRECISIONS)[number];

export interface DisplayPreferences {
  readonly unitMode: PayoutUnitMode;
  readonly currency: CurrencyCode;
  readonly baseStake: number;
  readonly precision: MetricPrecision;
}

export interface StudioPreferences {
  readonly version: typeof STUDIO_PREFERENCES_VERSION;
  readonly sound: SoundPreferences;
  readonly motion: MotionPreference;
  readonly layoutWidth: LayoutWidthPreference;
  readonly display: DisplayPreferences;
}

export interface SoundPreferencesPatch {
  readonly enabled?: boolean | undefined;
  readonly volume?: number | undefined;
  readonly categories?:
    | {
        readonly [Category in SoundCategory]?: boolean | undefined;
      }
    | undefined;
}

export interface DisplayPreferencesPatch {
  readonly unitMode?: PayoutUnitMode | undefined;
  readonly currency?: CurrencyCode | undefined;
  readonly baseStake?: number | undefined;
  readonly precision?: MetricPrecision | undefined;
}

export interface StudioPreferencesPatch {
  readonly sound?: SoundPreferencesPatch | undefined;
  readonly motion?: MotionPreference | undefined;
  readonly layoutWidth?: LayoutWidthPreference | undefined;
  readonly display?: DisplayPreferencesPatch | undefined;
}

export type StudioPreferencesUpdater =
  | StudioPreferencesPatch
  | ((
      current: StudioPreferences,
    ) => StudioPreferences | StudioPreferencesPatch);

export const DEFAULT_STUDIO_PREFERENCES: StudioPreferences = Object.freeze({
  version: STUDIO_PREFERENCES_VERSION,
  sound: Object.freeze({
    enabled: true,
    volume: 0.7,
    categories: Object.freeze({
      playtest: true,
      generation: true,
      optimization: false,
    }),
  }),
  motion: "system",
  layoutWidth: "wide",
  display: Object.freeze({
    unitMode: "multiplier",
    currency: "USD",
    baseStake: 1,
    precision: "standard",
  }),
});
