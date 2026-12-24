// src/components/layouts/pages/home/fonts.ts
// The hero tagline's serif. Loaded here, not in the root layout, so other
// pages don't download it. globals.css maps it to the font-display utility.
import { Cormorant_Garamond } from "next/font/google";

const cormorant = Cormorant_Garamond({
  subsets: ["latin"],
  weight: ["400", "500"],
  style: ["normal", "italic"],
  variable: "--font-cormorant",
  display: "swap",
});

/** Put on the home page wrapper so the hero can use the tagline font. */
export const homeFontVariables = cormorant.variable;
