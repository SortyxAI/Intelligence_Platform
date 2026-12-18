"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "./button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "./dialog";
import { Trash2, Loader2 } from "lucide-react";
import { toast } from "sonner";

export function DeleteButton({
  id,
  path,
  label = "Delete",
  description,
  onDark,
  iconOnly,
  redirectTo,
  successMessage = "Deleted successfully",
}: {
  id: string;
  path: string;
  label?: string;
  description?: string;
  /** Style for placement on a dark gradient header. */
  onDark?: boolean;
  /** With `onDark`: hide the text label (compact card headers). */
  iconOnly?: boolean;
  /** Navigate here after deleting (e.g. away from the deleted item's own page). */
  redirectTo?: string;
  successMessage?: string;
}) {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(false);

  async function handleDelete() {
    setLoading(true);
    const res = await fetch(`/api/${path}/delete`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id }),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      toast.error(data.error ?? "Delete failed");
      setLoading(false);
      return;
    }
    toast.success(successMessage);
    setOpen(false);
    setLoading(false);
    if (redirectTo) router.push(redirectTo);
    router.refresh();
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        {onDark ? (
          <Button
            variant="ghost"
            size="sm"
            aria-label={label}
            className={`border border-white/15 bg-white/10 text-xs text-red-200 hover:bg-red-500/25 hover:text-white focus-visible:ring-white/60 ${iconOnly ? "h-7 w-7 p-0" : "h-8 px-2.5"}`}
          >
            <Trash2 className={iconOnly ? "h-3.5 w-3.5" : "mr-1.5 h-3.5 w-3.5"} />
            {!iconOnly && label}
          </Button>
        ) : (
          <Button variant="outline" size="sm" className="h-7 w-7 p-0" aria-label={label}>
            <Trash2 className="h-3 w-3 text-destructive" />
          </Button>
        )}
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Confirm deletion</DialogTitle>
          <DialogDescription>
            {description ?? `Are you sure you want to delete this ${label}? This action cannot be undone.`}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={() => setOpen(false)} disabled={loading}>
            Cancel
          </Button>
          <Button variant="destructive" onClick={handleDelete} disabled={loading}>
            {loading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Delete
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
