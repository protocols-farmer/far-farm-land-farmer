import { cn } from "@/lib/utils";

export const FlourishOrnate = ({ className }: { className?: string }) => (
  <svg
    viewBox="0 0 239 240"
    className={cn(
      "absolute w-12 h-12 pointer-events-none text-primary/40 z-30",
      className,
    )}
    fill="currentColor"
    xmlns="http://www.w3.org/2000/svg"
  >
    <use href="#ornate-victoria" />
  </svg>
);
