import { defineConfig } from "tsdown";

// One ESM file with every dependency inside, so the server runs from `dist` alone (ADR 0016).
export default defineConfig({
	entry: { cli: "src/cli.ts" },
	format: "esm",
	platform: "node",
	target: "node24",
	fixedExtension: true,
	dts: false,
	clean: true,
	deps: { alwaysBundle: [/.*/], onlyBundle: false },
});
