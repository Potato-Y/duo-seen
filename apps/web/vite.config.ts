import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// The server checks Host, so the proxy presents the server's own address. The page's Origin
// stays as it is: the server's dev script allows http://localhost:5173 (ADR 0011).
const proxy = { target: "http://127.0.0.1:4820", changeOrigin: true };

export default defineConfig({
	plugins: [react(), tailwindcss()],
	build: { outDir: "dist", emptyOutDir: true },
	server: { port: 5173, proxy: { "/api": proxy, "/mcp": proxy } },
});
