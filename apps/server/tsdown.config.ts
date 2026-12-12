import { defineConfig } from "tsdown";

// One ESM file with every dependency inside, so `npx duo-seen` installs nothing else (ADR 0012).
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
