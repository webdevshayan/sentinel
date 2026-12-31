import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Sentinel — always-on AI teammates",
  description:
    "Open-source Grok-Bot-class agent platform: browser use + computer use, persistent memory, routines, vault, multi-provider multi-key AI. Your files on your own VPS, Termux phone, or desktop.",
  manifest: "/manifest.webmanifest",
  icons: { icon: "/icon.svg" },
  appleWebApp: { capable: true, statusBarStyle: "black-translucent", title: "Sentinel" },
};

export const viewport: Viewport = { themeColor: "#0d0d0d" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
