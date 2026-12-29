import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = { title: "Sentinel — always-on AI agents", description: "Open-source Grok-Bot-class agent platform" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <nav className="nav">
          <a href="/" className="brand">◈ sentinel</a>
          <a href="/chat">chat</a>
          <a href="/routines">routines</a>
          <a href="/files">files</a>
          <a href="/vault">vault</a>
          <a href="/keys">keys</a>
          <a href="/login">login</a>
        </nav>
        <main className="main">{children}</main>
      </body>
    </html>
  );
}
