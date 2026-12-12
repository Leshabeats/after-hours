import { Slot } from "@radix-ui/react-slot";
import type { ButtonHTMLAttributes } from "react";
import { cn } from "@/lib/utils";

export function FilterChip({
  active,
  className,
  asChild = false,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  active?: boolean;
  asChild?: boolean;
}) {
  const Comp = asChild ? Slot : "button";
  return (
    <Comp
      aria-pressed={asChild ? undefined : active}
      className={cn(
        "inline-flex min-h-10 shrink-0 items-center rounded-sm px-3 text-sm transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
        active ? "bg-accent-dim text-white" : "text-muted hover:bg-surface hover:text-fg",
        className,
      )}
      {...props}
    />
  );
}
