/** Fill-level alert rules — shared by the API, the email and the settings UI. */

export const ALERT_LEVELS = ["critical", "high", "medium", "low"] as const;
export type AlertLevel = (typeof ALERT_LEVELS)[number];

export const ALERT_LEVEL_RANK: Record<AlertLevel, number> = { low: 1, medium: 2, high: 3, critical: 4 };

export const ALERT_LEVEL_META: Record<
  AlertLevel,
  { label: string; description: string; color: string; soft: string; defaultThreshold: number; defaultEnabled: boolean }
> = {
  critical: {
    label: "Critical",
    description: "Bin is about to overflow — collect now",
    color: "#dc2626",
    soft: "#fef2f2",
    defaultThreshold: 90,
    defaultEnabled: true,
  },
  high: {
    label: "High",
    description: "Plan a collection on the next round",
    color: "#ea580c",
    soft: "#fff7ed",
    defaultThreshold: 80,
    defaultEnabled: false,
  },
  medium: {
    label: "Medium",
    description: "Filling steadily — keep an eye on it",
    color: "#d97706",
    soft: "#fffbeb",
    defaultThreshold: 60,
    defaultEnabled: false,
  },
  low: {
    label: "Low",
    description: "Early heads-up that the bin is half full",
    color: "#2563eb",
    soft: "#eff6ff",
    defaultThreshold: 50,
    defaultEnabled: false,
  },
};

export type LevelRule = { threshold: number; enabled: boolean };
export type LevelRules = Record<AlertLevel, LevelRule>;

export const CHANNELS = ["email", "whatsapp", "sms", "telegram"] as const;
export type Channel = (typeof CHANNELS)[number];

export type AlertSettings = {
  levels: LevelRules;
  channels: Record<Channel, boolean>;
  updatedAt: string | null;
};

export function defaultLevels(): LevelRules {
  return Object.fromEntries(
    ALERT_LEVELS.map((l) => [l, { threshold: ALERT_LEVEL_META[l].defaultThreshold, enabled: ALERT_LEVEL_META[l].defaultEnabled }])
  ) as LevelRules;
}

export function defaultSettings(): AlertSettings {
  return {
    levels: defaultLevels(),
    channels: { email: true, whatsapp: false, sms: false, telegram: false },
    updatedAt: null,
  };
}

type SettingsRow = {
  critical_threshold: number | string; critical_enabled: boolean;
  high_threshold: number | string; high_enabled: boolean;
  medium_threshold: number | string; medium_enabled: boolean;
  low_threshold: number | string; low_enabled: boolean;
  email_enabled: boolean; whatsapp_enabled: boolean; sms_enabled: boolean; telegram_enabled: boolean;
  updated_at?: string | null;
};

export function settingsFromRow(row: SettingsRow | null | undefined): AlertSettings {
  if (!row) return defaultSettings();
  const levels = Object.fromEntries(
    ALERT_LEVELS.map((l) => [
      l,
      { threshold: Number(row[`${l}_threshold` as const]), enabled: Boolean(row[`${l}_enabled` as const]) },
    ])
  ) as LevelRules;
  return {
    levels,
    channels: {
      email: row.email_enabled,
      whatsapp: row.whatsapp_enabled,
      sms: row.sms_enabled,
      telegram: row.telegram_enabled,
    },
    updatedAt: row.updated_at ?? null,
  };
}

export function settingsToRow(s: Pick<AlertSettings, "levels" | "channels">) {
  const row: Record<string, number | boolean> = {};
  for (const l of ALERT_LEVELS) {
    row[`${l}_threshold`] = s.levels[l].threshold;
    row[`${l}_enabled`] = s.levels[l].enabled;
  }
  for (const c of CHANNELS) row[`${c}_enabled`] = s.channels[c];
  return row;
}

/** Returns an error message per invalid level, or {} when valid. */
export function validateLevels(levels: LevelRules): Partial<Record<AlertLevel, string>> {
  const errors: Partial<Record<AlertLevel, string>> = {};
  for (const l of ALERT_LEVELS) {
    const t = levels[l].threshold;
    if (!Number.isFinite(t) || !Number.isInteger(t) || t < 1 || t > 100) errors[l] = "Enter a whole number from 1 to 100";
  }
  // Strictly increasing: low < medium < high < critical (all four, enabled or not),
  // so a bin always escalates in one direction.
  const order: AlertLevel[] = ["low", "medium", "high", "critical"];
  for (let i = 1; i < order.length; i++) {
    const lo = order[i - 1];
    const hi = order[i];
    if (!errors[hi] && !errors[lo] && levels[hi].threshold <= levels[lo].threshold) {
      errors[hi] = `Must be higher than ${ALERT_LEVEL_META[lo].label} (${levels[lo].threshold}%)`;
    }
  }
  return errors;
}

/** Highest enabled level the fill has reached, or null. */
export function levelForFill(levels: LevelRules, fill: number): AlertLevel | null {
  for (const l of ALERT_LEVELS) if (levels[l].enabled && fill >= levels[l].threshold) return l;
  return null;
}

export const EMAIL_RE = /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[^\s@<>(),;:"]{2,}$/;
