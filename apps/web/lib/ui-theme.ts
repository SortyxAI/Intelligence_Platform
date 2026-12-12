/**
 * Plain (non-client) theme constants and helpers, so server components can call
 * them. Re-exported by components/ui/app-ui.tsx.
 */

/* ----------------------------------------------------------------------------
 * Tones — every colour has an explicit light and dark value.
 * ------------------------------------------------------------------------- */
export type Tone = "primary" | "amber" | "red" | "slate" | "emerald" | "sky" | "violet";

export const TONES: Record<Tone, { chip: string; text: string; ring: string; bar: string }> = {
  primary: {
    chip: "bg-primary/10 text-primary dark:bg-primary/20",
    text: "text-foreground",
    ring: "hover:ring-primary/30 focus-visible:ring-primary/50",
    bar: "bg-primary",
  },
  amber: {
    chip: "bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-400",
    text: "text-amber-700 dark:text-amber-400",
    ring: "hover:ring-amber-500/30 focus-visible:ring-amber-500/50",
    bar: "bg-amber-500",
  },
  red: {
    chip: "bg-red-100 text-red-700 dark:bg-red-500/15 dark:text-red-400",
    text: "text-red-700 dark:text-red-400",
    ring: "hover:ring-red-500/30 focus-visible:ring-red-500/50",
    bar: "bg-red-500",
  },
  slate: {
    chip: "bg-slate-100 text-slate-700 dark:bg-slate-500/15 dark:text-slate-300",
    text: "text-slate-700 dark:text-slate-300",
    ring: "hover:ring-slate-500/30 focus-visible:ring-slate-500/50",
    bar: "bg-slate-500",
  },
  emerald: {
    chip: "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-400",
    text: "text-emerald-700 dark:text-emerald-400",
    ring: "hover:ring-emerald-500/30 focus-visible:ring-emerald-500/50",
    bar: "bg-emerald-500",
  },
  sky: {
    chip: "bg-sky-100 text-sky-700 dark:bg-sky-500/15 dark:text-sky-400",
    text: "text-sky-700 dark:text-sky-400",
    ring: "hover:ring-sky-500/30 focus-visible:ring-sky-500/50",
    bar: "bg-sky-500",
  },
  violet: {
    chip: "bg-violet-100 text-violet-700 dark:bg-violet-500/15 dark:text-violet-300",
    text: "text-violet-700 dark:text-violet-300",
    ring: "hover:ring-violet-500/30 focus-visible:ring-violet-500/50",
    bar: "bg-violet-500",
  },
};

export function fillTone(fill: number): Tone {
  return fill >= 85 ? "red" : fill >= 60 ? "amber" : "emerald";
}

/* ----------------------------------------------------------------------------
 * Header themes — three restrained dark gradients (see globals.css .hdr-*).
 * Pages alternate them in order so neighbouring headers are distinguishable
 * without becoming colourful. Text on them is always light.
 * ------------------------------------------------------------------------- */
export type HeaderTheme = "indigo" | "teal" | "graphite";

export const HEADER_THEMES: HeaderTheme[] = ["indigo", "teal", "graphite"];

/** Theme for the n-th header on a page (0-based), cycling indigo → teal → graphite. */
export const headerTheme = (i: number): HeaderTheme => HEADER_THEMES[((i % 3) + 3) % 3];

export const HEADER_CLASS: Record<HeaderTheme, string> = {
  indigo: "hdr-indigo",
  teal: "hdr-teal",
  graphite: "hdr-graphite",
};

/** Accent used for icon chips / eyebrows on each dark header. */
export const HEADER_ACCENT: Record<HeaderTheme, string> = {
  indigo: "text-indigo-200",
  teal: "text-teal-200",
  graphite: "text-slate-200",
};

/** Class for buttons placed on a dark header (ghost / outline look). */
export const onDarkButton =
  "border border-white/15 bg-white/10 text-white hover:bg-white/20 hover:text-white focus-visible:ring-white/60 focus-visible:ring-offset-0";
