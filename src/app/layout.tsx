import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { Toaster } from "@/components/ui/toaster";
import { ThemeProvider } from "@/components/app/theme-provider";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});
const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Repent Enterprise — POS & Retail Management System",
  description:
    "Point of Sale and Retail Management System for Repent Enterprise. Developed and Powered by KINGSTECH PLC.",
  applicationName: "Repent Enterprise POS",
  manifest: "/manifest.webmanifest",
  // The POS at / is an internal staff application behind authentication —
  // never for search indexing. (The public /shop surface overrides this with
  // live-state robots in src/app/shop/layout.tsx.)
  robots: { index: false, follow: false },
  icons: {
    // Official Repent Enterprise logo (emblem) — generated from the owner's
    // uploaded artwork; see scripts/gen-thermal-logo.py + public/brand/.
    icon: [
      { url: "/favicon.ico", sizes: "48x48" },
      { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
    ],
    apple: "/icons/apple-touch-icon.png",
  },
  appleWebApp: { capable: true, statusBarStyle: "default", title: "Repent Enterprise" },
};

export const viewport: Viewport = {
  themeColor: "#0F1D3A",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      {/* lg:overflow-hidden — on desktop the app shell owns ALL scrolling (h-screen
          + internal panes); a scrollable document there is always a bug (abs-positioned
          escapes like sr-only labels extend it, then wheel scroll-chaining or
          scrollIntoView slides the whole shell — header included — off-screen).
          Mobile (<lg) keeps natural document scrolling. Print paths force overflow
          back to visible via globals.css / print-receipt.ts. */}
      <body
        className={`${geistSans.variable} ${geistMono.variable} antialiased bg-background text-foreground lg:overflow-hidden`}
      >
        <ThemeProvider>
          {children}
          <Toaster />
        </ThemeProvider>
      </body>
    </html>
  );
}
