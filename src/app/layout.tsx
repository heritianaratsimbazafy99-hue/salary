import type { Metadata } from "next";
import { Archivo, Bricolage_Grotesque, Instrument_Serif, Petrona } from "next/font/google";
import "./globals.css";

import { GROUP_BRAND, PRODUCT_NAME } from "@/lib/brand/brand";

// Typography of the Groupe TRIO identity: Bricolage Grotesque for display,
// Archivo for text, Petrona italic for the emphasised word of a headline.
const archivo = Archivo({
  subsets: ["latin"],
  display: "swap",
  variable: "--font-archivo",
});

const bricolage = Bricolage_Grotesque({
  subsets: ["latin"],
  display: "swap",
  variable: "--font-bricolage",
});

const petrona = Petrona({
  subsets: ["latin"],
  display: "swap",
  style: ["italic"],
  weight: ["400", "500"],
  variable: "--font-petrona",
});

// Smilebox's headline serif, only used for accents inside the Smilebox theme.
const instrument = Instrument_Serif({
  subsets: ["latin"],
  display: "swap",
  style: ["italic"],
  weight: "400",
  preload: false,
  variable: "--font-instrument",
});

export const metadata: Metadata = {
  // Each page sets its own short title ("Imports de paie") rendered as
  // "Imports de paie · TrioPay"; pages without one keep the brand title.
  title: {
    default: `${PRODUCT_NAME} | Votre paie, gérée par le ${GROUP_BRAND.name}`,
    template: `%s · ${PRODUCT_NAME}`,
  },
  description: `Avec ${PRODUCT_NAME}, le ${GROUP_BRAND.name} gère la paie de plusieurs sociétés : les collaborateurs accompagnés par Madajob et Smilebox y retrouvent leurs fiches de paie, en clair et en toute confidentialité.`,
};

// Flag the document as JS-enabled before paint so reveal animations only hide
// content when JavaScript can bring it back. No-JS users see everything.
const JS_FLAG = "document.documentElement.classList.add('js');";

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html
      lang="fr"
      className={`${archivo.variable} ${bricolage.variable} ${petrona.variable} ${instrument.variable}`}
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: JS_FLAG }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
