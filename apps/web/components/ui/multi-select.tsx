"use client";

import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, Search, X } from "lucide-react";
import { cn } from "@/lib/utils";

export type MultiSelectOption = { value: string; label: string; hint?: string | null };

/**
 * Searchable multi-select dropdown. An empty selection means "all": the trigger shows
 * `allLabel`, and choosing the "all" row clears the selection. The list renders in a
 * portal so cards with overflow-hidden (Section) do not clip it.
 */
export function MultiSelect({
  options,
  selected,
  onChange,
  allLabel = "All",
  noun = "item",
  ariaLabel,
  className,
  disabled,
}: {
  options: MultiSelectOption[];
  selected: string[];
  onChange: (next: string[]) => void;
  allLabel?: string;
  /** Singular noun for the summary, e.g. "bin" → "3 bins selected". */
  noun?: string;
  ariaLabel: string;
  className?: string;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const rootRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number; width: number } | null>(null);

  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const r = triggerRef.current?.getBoundingClientRect();
      if (r) setPos({ top: r.bottom + 4, left: r.left, width: r.width });
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open]);
  const listId = useId();
  const chosen = useMemo(() => new Set(selected), [selected]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!rootRef.current?.contains(t) && !panelRef.current?.contains(t)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  // Focus the search once the panel has been placed and rendered.
  const placed = open && !!pos;
  useEffect(() => {
    if (placed) searchRef.current?.focus();
  }, [placed]);
  useEffect(() => {
    if (!open) {
      setPos(null);
      setQuery("");
    }
  }, [open]);

  const q = query.trim().toLowerCase();
  const visible = q
    ? options.filter((o) => o.label.toLowerCase().includes(q) || (o.hint ?? "").toLowerCase().includes(q))
    : options;

  const toggle = (v: string) => onChange(chosen.has(v) ? selected.filter((s) => s !== v) : [...selected, v]);

  const summary =
    selected.length === 0
      ? allLabel
      : selected.length === 1
        ? (options.find((o) => o.value === selected[0])?.label ?? `1 ${noun} selected`)
        : `${selected.length} ${noun}s selected`;

  return (
    <div ref={rootRef} className={cn("relative", className)}>
      <button
        ref={triggerRef}
        type="button"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        disabled={disabled}
        onClick={() => setOpen((o) => !o)}
        className="flex h-10 w-full items-center justify-between gap-2 rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus:outline-none focus:ring-2 focus:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
      >
        <span className={cn("truncate", selected.length === 0 && "text-foreground")}>{summary}</span>
        <span className="flex shrink-0 items-center gap-1">
          {selected.length > 0 && (
            <span className="rounded bg-primary/10 px-1.5 text-[10px] font-semibold tabular-nums text-primary">
              {selected.length}
            </span>
          )}
          <ChevronDown className={cn("h-4 w-4 opacity-50 transition-transform", open && "rotate-180")} />
        </span>
      </button>

      {open && pos && createPortal(
        <div
          ref={panelRef}
          style={{ position: "fixed", top: pos.top, left: pos.left, width: Math.max(pos.width, 256) }}
          className="z-50 overflow-hidden rounded-md border bg-popover text-popover-foreground shadow-md"
        >
          <div className="flex items-center gap-2 border-b px-2.5">
            <Search className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
            <input
              ref={searchRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={`Search ${noun}s…`}
              aria-label={`Search ${noun}s`}
              className="h-9 w-full bg-transparent text-sm outline-none placeholder:text-muted-foreground"
            />
            {query && (
              <button type="button" aria-label="Clear search" onClick={() => setQuery("")} className="text-muted-foreground hover:text-foreground">
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
          <ul id={listId} role="listbox" aria-multiselectable="true" aria-label={ariaLabel} className="max-h-64 overflow-y-auto p-1">
            {!q && (
              <Row label={allLabel} checked={selected.length === 0} onClick={() => onChange([])} />
            )}
            {visible.map((o) => (
              <Row key={o.value} label={o.label} hint={o.hint} checked={chosen.has(o.value)} onClick={() => toggle(o.value)} />
            ))}
            {visible.length === 0 && <li className="px-2 py-3 text-center text-xs text-muted-foreground">No matches</li>}
          </ul>
          <div className="flex items-center justify-between border-t px-2.5 py-1.5 text-xs">
            <span className="text-muted-foreground">
              {selected.length === 0 ? `All ${options.length} ${noun}s` : `${selected.length} of ${options.length}`}
            </span>
            <span className="flex gap-3">
              {selected.length > 0 && (
                <button type="button" className="text-muted-foreground hover:text-foreground" onClick={() => onChange([])}>
                  Clear
                </button>
              )}
              <button type="button" className="font-medium text-primary hover:underline" onClick={() => setOpen(false)}>
                Done
              </button>
            </span>
          </div>
        </div>,
        document.body,
      )}
    </div>
  );
}

function Row({ label, hint, checked, onClick }: { label: string; hint?: string | null; checked: boolean; onClick: () => void }) {
  return (
    <li
      role="option"
      aria-selected={checked}
      tabIndex={0}
      onClick={onClick}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onClick();
        }
      }}
      className="flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-none hover:bg-accent focus-visible:bg-accent"
    >
      <span
        className={cn(
          "flex h-4 w-4 shrink-0 items-center justify-center rounded border",
          checked ? "border-primary bg-primary text-primary-foreground" : "border-input",
        )}
        aria-hidden
      >
        {checked && <Check className="h-3 w-3" />}
      </span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {hint && <span className="max-w-[45%] shrink-0 truncate text-[11px] text-muted-foreground">{hint}</span>}
    </li>
  );
}
