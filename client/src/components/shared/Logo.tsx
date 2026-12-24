// FILE: src/components/shared/Logo.tsx

import Image from "next/image";
import { cn } from "@/lib/utils";

export default function Logo({ isCollapsed }: { isCollapsed?: boolean }) {
  return (
    <div className="inline-flex items-center gap-2 text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-ring">
      <Image
        src="/open.png"
        alt="Far Farm Land logo"
        width={24}
        height={24}
      />

      <span
        className={cn(
          "text-lg font-bold ",
          isCollapsed && "hidden",
        )}
      >
        Far Farm Land
      </span>
    </div>
  );
}
