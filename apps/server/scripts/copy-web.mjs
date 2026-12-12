// Copies the web build into the server bundle, where cli.mjs serves it from `public/`, and the
// repository README next to package.json, so the published npm package has one.
import { copyFile, cp, rm, stat } from "node:fs/promises";

const source = new URL("../../web/dist/", import.meta.url);
const target = new URL("../dist/public/", import.meta.url);

const found = await stat(source).then(
	(entry) => entry.isDirectory(),
	() => false,
);
await copyFile(
	new URL("../../../README.md", import.meta.url),
	new URL("../README.md", import.meta.url),
);
await rm(target, { recursive: true, force: true });
if (found) {
	await cp(source, target, { recursive: true });
	console.log("Copied apps/web/dist to apps/server/dist/public.");
} else {
	console.warn(
		"warning: apps/web/dist is missing. Run `npm run build -w @duo-seen/web` first. The server will answer pages with a hint.",
	);
}
