import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "ХЛЕБНО OS",
    short_name: "ХЛЕБНО OS",
    description: "Система управления пекарней ХЛЕБНО",
    start_url: "/",
    display: "standalone",
    background_color: "#f6f3ec",
    theme_color: "#2b2a27",
    lang: "ru",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
