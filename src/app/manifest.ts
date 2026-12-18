import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Ubik360Hub",
    short_name: "Ubik360Hub",
    description: "All of Jose's mail in one place.",
    start_url: "/mail",
    scope: "/",
    display: "standalone",
    background_color: "#f0ece5",
    theme_color: "#f0ece5",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
