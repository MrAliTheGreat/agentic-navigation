import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
    plugins: [react()],
    // Reads the .env in the repo root. Only variables starting with VITE_ reach the browser.
    envDir: "..",
    server: {
        port: 5173,
        strictPort: true,
        proxy: { "/api": "http://127.0.0.1:3000" },
    },
});
