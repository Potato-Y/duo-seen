// Copies the web build into the server bundle, where cli.mjs serves it from `public/`, and the
// repository README and LICENSE next to package.json.
import { copyFile, cp, rm, stat } from "node:fs/promises";

const source = new URL("../../web/dist/", import.meta.url);
const target = new URL("../dist/public/", import.meta.url);

const found = await stat(source).then(
	(entry) => entry.isDirectory(),
	() => false,
);
// npm puts README.md and LICENSE of the package folder into the published package.
for (const name of ["README.md", "LICENSE"]) {
	await copyFile(
		new URL(`../../../${name}`, import.meta.url),
		new URL(`../${name}`, import.meta.url),
	);
}
await rm(target, { recursive: true, force: true });
if (found) {
	await cp(source, target, { recursive: true });
	console.log("Copied apps/web/dist to apps/server/dist/public.");
} else {
	console.warn(
		"warning: apps/web/dist is missing. Run `npm run build -w @duo-seen/web` first. The server will answer pages with a hint.",
	);
}
