import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// Nothing is put inside the page as data: the app's own rules only allow files from this server.
export default defineConfig({ root: "web", plugins: [react()], build: { outDir: "../dist", emptyOutDir: true, assetsInlineLimit: 0, target: "es2023" } });
