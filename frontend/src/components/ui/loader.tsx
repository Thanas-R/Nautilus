import { cn } from "@/lib/utils";

/**
 * Small inline spinner used while a panel waits on the API. It inherits the
 * current text colour, so one component works on light and dark surfaces.
 */
export function Loader({ className }: { className?: string }) {
  return (
    <span
      role="status"
      aria-label="Loading"
      className={cn(
        "inline-block h-5 w-5 animate-spin rounded-full border-2 border-current border-t-transparent",
        className,
      )}
    >
      <span className="sr-only">Loading</span>
    </span>
  );
}
