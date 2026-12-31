import type { MetadataRoute } from "next";

// PWA — installable on Android/iOS from the browser ("Add to Home screen").
// The Expo APK (mobile/) remains the full native app; this makes the web app
// installable for everyone else at zero cost.
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Sentinel — always-on AI teammates",
    short_name: "Sentinel",
    description: "Named AI agents with real browsers, lifetime memory, and your own storage.",
    start_url: "/",
    display: "standalone",
    background_color: "#0d0d0d",
    theme_color: "#0d0d0d",
    icons: [{ src: "/icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" }],
  };
}
