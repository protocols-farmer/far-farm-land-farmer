import { CornerFlourish } from "./CornerFlourish";
import { FlourishOrnate } from "./FlourishOrnate";
import { SideFlourish } from "./SideFlourish";

interface OrnateFrameProps {
  /** Which decorations to draw. Defaults to all three layers. */
  corners?: boolean;
  ornates?: boolean;
  sides?: boolean;
  /** Extra classes added to every piece, e.g. "z-20". */
  className?: string;
  /** Corner offset classes; tweak for tighter or looser borders. */
  cornerOffset?: "sm" | "md";
}

// Literal class names so Tailwind's scanner can see them.
const CORNER_POSITIONS = {
  sm: [
    "-top-1 -left-1 rotate-0",
    "-top-1 -right-1 rotate-90",
    "-bottom-1 -left-1 -rotate-90",
    "-bottom-1 -right-1 rotate-180",
  ],
  md: [
    "-top-1.5 -left-1.5 rotate-0",
    "-top-1.5 -right-1.5 rotate-90",
    "-bottom-1.5 -left-1.5 -rotate-90",
    "-bottom-1.5 -right-1.5 rotate-180",
  ],
} as const;

/**
 * The vintage frame drawn around cards: corner brackets, Victorian ornaments
 * and diamond side markers. Place inside a `relative` container.
 */
export function OrnateFrame({
  corners = true,
  ornates = true,
  sides = true,
  className = "",
  cornerOffset = "sm",
}: OrnateFrameProps) {
  const pos = CORNER_POSITIONS[cornerOffset];
  const c = (classes: string) => `${classes} ${className}`;

  return (
    <>
      {corners && (
        <>
          <CornerFlourish className={c(pos[0])} />
          <CornerFlourish className={c(pos[1])} />
          <CornerFlourish className={c(pos[2])} />
          <CornerFlourish className={c(pos[3])} />
        </>
      )}
      {ornates && (
        <>
          <FlourishOrnate className={c("-top-2 -left-2 -rotate-90")} />
          <FlourishOrnate className={c("-top-2 -right-2 rotate-0")} />
          <FlourishOrnate className={c("-bottom-2 -right-2 rotate-90")} />
          <FlourishOrnate className={c("-bottom-2 -left-2 rotate-180")} />
        </>
      )}
      {sides && (
        <>
          <SideFlourish className={c("-top-2 left-1/2 -translate-x-1/2 bg-card px-2")} />
          <SideFlourish className={c("-bottom-2 left-1/2 -translate-x-1/2 rotate-180 bg-card px-2")} />
          <SideFlourish className={c("-left-3.5 top-1/2 -translate-y-1/2 -rotate-90 bg-card px-2")} />
          <SideFlourish className={c("-right-3.5 top-1/2 -translate-y-1/2 rotate-90 bg-card px-2")} />
        </>
      )}
    </>
  );
}
