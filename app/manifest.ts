import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "DailyBrief",
    short_name: "DailyBrief",
    description: "Prywatny brief dnia z poczty i kalendarza",
    lang: "pl",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#0f172a",
    theme_color: "#312e81",
    icons: [
      { src: "/icons/icon-192-v2.png", sizes: "192x192", type: "image/png" },
      { src: "/icons/icon-512-v2.png", sizes: "512x512", type: "image/png" },
      { src: "/icons/icon-maskable-512-v2.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    shortcuts: [
      { name: "Brief teraz", short_name: "Brief teraz", url: "/?akcja=brief-teraz", icons: [{ src: "/icons/icon-192-v2.png", sizes: "192x192" }] },
      { name: "Mów", short_name: "Mów", url: "/?akcja=mow", icons: [{ src: "/icons/icon-192-v2.png", sizes: "192x192" }] },
      { name: "Tryb auto", short_name: "Tryb auto", url: "/auto", icons: [{ src: "/icons/icon-192-v2.png", sizes: "192x192" }] },
    ],
  };
}
