import { cn } from "@/lib/utils";

export const CornerFlourish = ({ className }: { className?: string }) => (
  <svg
    viewBox="0 0 40 40"
    className={cn(
      "absolute w-12 h-12 pointer-events-none text-primary/40 z-30",
      className,
    )}
    fill="none"
    stroke="currentColor"
    strokeWidth="1.2"
  >
    <path d="M38 2H10C5.58 2 2 5.58 2 10V38" />
    <path d="M30 6H12C8.68 6 6 8.68 6 12V30" />
    <path d="M2 10C2 10 6 10 8 6C10 2 10 2 10 2" />
    <circle cx="3" cy="3" r="1" fill="currentColor" stroke="none" />
  </svg>
);
