"use client";

import type { HeaderTheme } from "@/lib/ui-theme";
import { WasteClassPanel } from "@/components/waste-classes/waste-class-panel";

/** Waste classes for one bin (bin detail page). Same panel as the dashboard's all-bins view. */
export function BinWasteClassPanel({ binId, theme = "indigo" }: { binId: string; theme?: HeaderTheme }) {
  return <WasteClassPanel binId={binId} theme={theme} />;
}
