import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// Relative base so the same build runs from a domain root, a GitHub Pages folder or a USB stick at the venue.
export default defineConfig({ base: "./", plugins: [react()], build: { target: "es2022" } });
