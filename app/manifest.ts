import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Briefly",
    short_name: "Briefly",
    description: "Prywatny brief dnia z poczty i kalendarza",
    lang: "pl",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#0f172a",
    theme_color: "#3b2bb8",
    icons: [
      { src: "/icons/icon-192-v3.png", sizes: "192x192", type: "image/png" },
      { src: "/icons/icon-512-v3.png", sizes: "512x512", type: "image/png" },
      { src: "/icons/icon-v3.svg", sizes: "any", type: "image/svg+xml" },
      { src: "/icons/icon-maskable-512-v3.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    shortcuts: [
      { name: "Brief teraz", short_name: "Brief teraz", url: "/?akcja=brief-teraz", icons: [{ src: "/icons/icon-192-v3.png", sizes: "192x192" }] },
      { name: "Mów", short_name: "Mów", url: "/?akcja=mow", icons: [{ src: "/icons/icon-192-v3.png", sizes: "192x192" }] },
      { name: "Tryb jazdy", short_name: "Jazda", url: "/jazda", icons: [{ src: "/icons/icon-192-v3.png", sizes: "192x192" }] },
    ],
  };
}
