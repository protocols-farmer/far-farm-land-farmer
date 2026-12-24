import { cn } from "@/lib/utils";

export const SideFlourish = ({ className }: { className?: string }) => (
  <svg
    viewBox="0 0 24 12"
    className={cn(
      "absolute w-8 h-4 pointer-events-none text-primary/40 z-30",
      className,
    )}
    fill="currentColor"
    stroke="none"
  >
    <path d="M12 0L14 4H10L12 0ZM12 12L10 8H14L12 12ZM0 6L4 4V8L0 6ZM24 6L20 8V4L24 6Z" />
    <circle cx="6" cy="6" r="1.5" className="fill-card px-2" />
    <circle cx="18" cy="6" r="1.5" className="fill-card px-2" />
  </svg>
);
