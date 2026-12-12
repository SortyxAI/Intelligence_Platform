"use client";

import Link from "next/link";
import { isValidElement, useId, useState } from "react";
import { ArrowUpRight, ChevronDown, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  HEADER_ACCENT,
  HEADER_CLASS,
  TONES,
  fillTone,
  type HeaderTheme,
  type Tone,
} from "@/lib/ui-theme";

export * from "@/lib/ui-theme";


type IconType = React.ComponentType<{ className?: string }>;
/** A component, or an already-rendered element (server components can't pass components to client ones). */
type IconProp = IconType | React.ReactElement;

function renderIcon(icon: IconProp, className: string) {
  if (isValidElement(icon)) return icon;
  const Icon = icon as IconType;
  return <Icon className={className} />;
}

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
  eyebrow?: React.ReactNode;
  title: React.ReactNode;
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
          <h1 className="mt-1 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-2xl text-white sm:text-[28px]">{title}</h1>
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
  icon,
  tone = "primary",
  hint,
  href,
  emphasize,
}: {
  label: string;
  value: React.ReactNode;
  icon: IconProp;
  tone?: Tone;
  hint?: React.ReactNode;
  href?: string;
  emphasize?: boolean;
}) {
  const t = TONES[tone];
  const body = (
    <>
      <div className="flex items-start justify-between gap-3">
        <span className={cn("flex h-10 w-10 shrink-0 items-center justify-center rounded-lg [&_svg]:h-5 [&_svg]:w-5", t.chip)}>
          {renderIcon(icon, "h-5 w-5")}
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
  icon,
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
  icon?: IconProp;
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
      {icon && (
        <span
          className={cn(
            "flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white/10 ring-1 ring-inset ring-white/10 [&_svg]:h-4 [&_svg]:w-4",
            HEADER_ACCENT[theme]
          )}
        >
          {renderIcon(icon, "h-4 w-4")}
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

/* ----------------------------------------------------------------------------
 * Fleet fill strip — one segment per bin, for use inside a dark PageHeader.
 * ------------------------------------------------------------------------- */
function StripLegend({ tone, label }: { tone: Tone; label: string }) {
  return (
    <span className="inline-flex items-center gap-1">
      <span className={cn("h-1.5 w-1.5 rounded-full", TONES[tone].bar)} />
      {label}
    </span>
  );
}

export function FleetFillStrip({
  bins,
  emptyText = "No bins yet.",
  fullThreshold = 85,
  label = "Fleet fill levels",
}: {
  bins: { id: string; device_id: string; fill: number }[];
  emptyText?: string;
  fullThreshold?: number;
  label?: string;
}) {
  if (bins.length === 0) return <p className="text-xs text-white/70">{emptyText}</p>;
  return (
    <div>
      <div className="mb-2 flex items-center justify-between text-[11px] text-white/70">
        <span className="font-medium uppercase tracking-wide">{label}</span>
        <span className="hidden items-center gap-3 sm:flex">
          <StripLegend tone="emerald" label="< 60%" />
          <StripLegend tone="amber" label={`60–${fullThreshold - 1}%`} />
          <StripLegend tone="red" label={`≥ ${fullThreshold}%`} />
        </span>
      </div>
      <div className="flex gap-1">
        {bins.map((b) => (
          <Link
            key={b.id}
            href={`/bins/${b.id}`}
            title={`${b.device_id}: ${Math.round(b.fill)}%`}
            className="group h-2.5 min-w-[3px] flex-1 overflow-hidden rounded-full bg-white/15 outline-none focus-visible:ring-2 focus-visible:ring-white/70"
          >
            <span
              className={cn("block h-full rounded-full transition-all group-hover:opacity-80", TONES[fillTone(b.fill)].bar)}
              style={{ width: `${Math.max(b.fill, 2)}%` }}
            />
          </Link>
        ))}
      </div>
    </div>
  );
}

/* ----------------------------------------------------------------------------
 * Status pill — for bin status on a dark header.
 * ------------------------------------------------------------------------- */
const STATUS_DOT: Record<string, string> = {
  active: "bg-emerald-400",
  offline: "bg-red-400",
  unregistered: "bg-slate-400",
  maintenance: "bg-amber-400",
  decommissioned: "bg-slate-500",
};

export function StatusPill({ status, label }: { status: string; label: string }) {
  return (
    <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-white/10 px-2 py-0.5 text-[10px] font-medium text-white/90 ring-1 ring-inset ring-white/15">
      <span className={cn("h-1.5 w-1.5 rounded-full", STATUS_DOT[status] ?? "bg-slate-400")} />
      {label}
    </span>
  );
}

/* ----------------------------------------------------------------------------
 * Form action bar — consistent save / cancel row under a form's sections.
 * ------------------------------------------------------------------------- */
export function FormActions({
  error,
  loading,
  submitLabel,
  onCancel,
}: {
  error?: string | null;
  loading?: boolean;
  submitLabel: string;
  onCancel?: () => void;
}) {
  return (
    <div className="flex flex-col gap-3 rounded-xl border bg-card px-4 py-3 card-shadow sm:flex-row sm:items-center sm:justify-between sm:px-5">
      <p role={error ? "alert" : undefined} className={cn("text-sm", error ? "text-destructive" : "text-muted-foreground")}>
        {error ?? "Review the details above, then save."}
      </p>
      <div className="flex shrink-0 gap-2">
        {onCancel && (
          <Button type="button" variant="outline" onClick={onCancel} disabled={loading}>
            Cancel
          </Button>
        )}
        <Button type="submit" disabled={loading}>
          {loading && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
          {loading ? "Saving…" : submitLabel}
        </Button>
      </div>
    </div>
  );
}
