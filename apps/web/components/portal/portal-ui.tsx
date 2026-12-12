"use client";

import Link from "next/link";
import { useId, useState } from "react";
import { ArrowUpRight, ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";

type IconType = React.ComponentType<{ className?: string }>;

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

const HEADER_CLASS: Record<HeaderTheme, string> = {
  indigo: "hdr-indigo",
  teal: "hdr-teal",
  graphite: "hdr-graphite",
};

/** Accent used for icon chips / eyebrows on each dark header. */
const HEADER_ACCENT: Record<HeaderTheme, string> = {
  indigo: "text-indigo-200",
  teal: "text-teal-200",
  graphite: "text-slate-200",
};

/** Class for buttons placed on a dark header (ghost / outline look). */
export const onDarkButton =
  "border border-white/15 bg-white/10 text-white hover:bg-white/20 hover:text-white focus-visible:ring-white/60 focus-visible:ring-offset-0";

/** Small count pill for use inside dark headers. */
export function HeaderCount({ children }: { children: React.ReactNode }) {
  return (
    <span className="rounded-md bg-white/15 px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-white">
      {children}
    </span>
  );
}

/* ----------------------------------------------------------------------------
 * Page header
 * ------------------------------------------------------------------------- */
export function PageHeader({
  eyebrow,
  title,
  description,
  actions,
  children,
  theme = "indigo",
}: {
  eyebrow?: string;
  title: string;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  children?: React.ReactNode;
  theme?: HeaderTheme;
}) {
  return (
    <header className={cn("relative overflow-hidden rounded-xl text-white card-shadow-lg", HEADER_CLASS[theme])}>
      <div
        className="pointer-events-none absolute -right-16 -top-24 h-64 w-64 rounded-full bg-white/5 blur-2xl"
        aria-hidden
      />
      <div className="relative flex flex-col gap-4 p-5 sm:flex-row sm:items-start sm:justify-between sm:p-6">
        <div className="min-w-0">
          {eyebrow && (
            <p className={cn("text-[11px] font-semibold uppercase tracking-[0.14em]", HEADER_ACCENT[theme])}>{eyebrow}</p>
          )}
          <h1 className="mt-1 truncate text-2xl text-white sm:text-[28px]">{title}</h1>
          {description && <div className="mt-1.5 text-sm text-white/75">{description}</div>}
        </div>
        {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
      </div>
      {children && <div className="relative border-t border-white/10 bg-black/10 px-5 py-4 sm:px-6">{children}</div>}
    </header>
  );
}

/* ----------------------------------------------------------------------------
 * KPI / stat tile — optionally a link to the page that explains the number.
 * ------------------------------------------------------------------------- */
export function StatTile({
  label,
  value,
  icon: Icon,
  tone = "primary",
  hint,
  href,
  emphasize,
}: {
  label: string;
  value: React.ReactNode;
  icon: IconType;
  tone?: Tone;
  hint?: React.ReactNode;
  href?: string;
  emphasize?: boolean;
}) {
  const t = TONES[tone];
  const body = (
    <>
      <div className="flex items-start justify-between gap-3">
        <span className={cn("flex h-10 w-10 shrink-0 items-center justify-center rounded-lg", t.chip)}>
          <Icon className="h-5 w-5" />
        </span>
        {href && (
          <ArrowUpRight className="h-4 w-4 text-muted-foreground/60 transition-all duration-200 group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:text-foreground" />
        )}
      </div>
      <div className="mt-4">
        <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
        <p
          className={cn(
            "mt-1 text-[28px] font-semibold leading-none tracking-tight tabular-nums",
            emphasize ? t.text : "text-foreground"
          )}
        >
          {value}
        </p>
        {hint && <p className="mt-2 text-xs text-muted-foreground">{hint}</p>}
      </div>
    </>
  );

  const base =
    "group relative block rounded-xl border bg-card p-4 sm:p-5 card-shadow transition-all duration-200 outline-none";

  if (!href) return <div className={base}>{body}</div>;

  return (
    <Link
      href={href}
      aria-label={`${label}: view details`}
      className={cn(
        base,
        "ring-0 ring-transparent hover:-translate-y-0.5 hover:ring-2 hover:card-shadow-lg focus-visible:ring-2 active:translate-y-0",
        t.ring
      )}
    >
      {body}
    </Link>
  );
}

/* ----------------------------------------------------------------------------
 * Section — a clearly separated card with a header row. Optionally collapsible.
 * ------------------------------------------------------------------------- */
export function Section({
  id,
  title,
  description,
  icon: Icon,
  theme = "indigo",
  action,
  collapsible,
  defaultOpen = true,
  open: openProp,
  onOpenChange,
  badge,
  className,
  contentClassName,
  children,
}: {
  id?: string;
  title: React.ReactNode;
  description?: React.ReactNode;
  icon?: IconType;
  theme?: HeaderTheme;
  action?: React.ReactNode;
  collapsible?: boolean;
  defaultOpen?: boolean;
  /** Controlled open state (e.g. Expand all / Collapse all). */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  badge?: React.ReactNode;
  className?: string;
  contentClassName?: string;
  children: React.ReactNode;
}) {
  const [openState, setOpenState] = useState(defaultOpen);
  const open = openProp ?? openState;
  const setOpen = (v: boolean) => {
    if (openProp === undefined) setOpenState(v);
    onOpenChange?.(v);
  };
  const contentId = useId();
  const isOpen = !collapsible || open;

  const heading = (
    <div className="flex min-w-0 items-center gap-3">
      {Icon && (
        <span
          className={cn(
            "flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white/10 ring-1 ring-inset ring-white/10",
            HEADER_ACCENT[theme]
          )}
        >
          <Icon className="h-4 w-4" />
        </span>
      )}
      <div className="min-w-0 text-left">
        <div className="flex items-center gap-2">
          <h2 className="truncate text-[15px] font-semibold leading-tight text-white">{title}</h2>
          {badge}
        </div>
        {description && <p className="mt-0.5 truncate text-xs text-white/70">{description}</p>}
      </div>
    </div>
  );

  return (
    <section id={id} className={cn("scroll-anchor overflow-hidden rounded-xl border bg-card card-shadow", className)}>
      <div className={cn("flex items-center justify-between gap-3 px-4 py-3 text-white sm:px-5", HEADER_CLASS[theme])}>
        {collapsible ? (
          <button
            type="button"
            onClick={() => setOpen(!open)}
            aria-expanded={open}
            aria-controls={contentId}
            className="-mx-2 -my-1.5 flex min-w-0 flex-1 items-center justify-between gap-3 rounded-lg px-2 py-1.5 transition-colors hover:bg-white/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
          >
            {heading}
            <ChevronDown
              className={cn("h-4 w-4 shrink-0 text-white/70 transition-transform duration-200", open && "rotate-180")}
            />
          </button>
        ) : (
          heading
        )}
        {action && <div className="shrink-0">{action}</div>}
      </div>
      <div
        id={contentId}
        className={cn(
          "grid transition-[grid-template-rows,opacity] duration-300 ease-out",
          isOpen ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0"
        )}
        aria-hidden={!isOpen}
      >
        <div className={cn("overflow-hidden", !isOpen && "invisible")}>
          <div className={cn("px-4 py-4 sm:px-5", contentClassName)}>{children}</div>
        </div>
      </div>
    </section>
  );
}

/* ----------------------------------------------------------------------------
 * Live indicator
 * ------------------------------------------------------------------------- */
export function LiveIndicator({ updatedAt, className }: { updatedAt?: Date | null; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/10 px-2.5 py-1 text-[11px] font-medium text-white/85 backdrop-blur",
        className
      )}
      title={updatedAt ? `Last update ${updatedAt.toLocaleTimeString()}` : undefined}
    >
      <span className="relative flex h-2 w-2">
        <span className="absolute inline-flex h-full w-full rounded-full bg-emerald-500 animate-pulse-ring" />
        <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
      </span>
      Live
      {updatedAt && (
        <span className="hidden tabular-nums sm:inline">
          · {updatedAt.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}
        </span>
      )}
    </span>
  );
}

/* ----------------------------------------------------------------------------
 * Segmented control (filters)
 * ------------------------------------------------------------------------- */
export function Segmented<T extends string>({
  value,
  onChange,
  options,
  ariaLabel,
}: {
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: string; count?: number }[];
  ariaLabel: string;
}) {
  return (
    <div role="tablist" aria-label={ariaLabel} className="inline-flex flex-wrap items-center gap-1 rounded-lg border bg-muted/40 p-1">
      {options.map((o) => {
        const active = o.value === value;
        return (
          <button
            key={o.value}
            role="tab"
            type="button"
            aria-selected={active}
            onClick={() => onChange(o.value)}
            className={cn(
              "inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              active
                ? "bg-card text-foreground shadow-sm ring-1 ring-border"
                : "text-muted-foreground hover:text-foreground"
            )}
          >
            {o.label}
            {o.count != null && (
              <span
                className={cn(
                  "rounded px-1.5 text-[10px] tabular-nums",
                  active ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground"
                )}
              >
                {o.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

/* ----------------------------------------------------------------------------
 * Fill bar
 * ------------------------------------------------------------------------- */
export function FillBar({ value, className }: { value: number; className?: string }) {
  const v = Math.max(0, Math.min(100, value));
  return (
    <div
      className={cn("h-1.5 w-full overflow-hidden rounded-full bg-muted", className)}
      role="progressbar"
      aria-valuenow={Math.round(v)}
      aria-valuemin={0}
      aria-valuemax={100}
    >
      <div className={cn("h-full rounded-full transition-[width] duration-500", TONES[fillTone(v)].bar)} style={{ width: `${v}%` }} />
    </div>
  );
}
