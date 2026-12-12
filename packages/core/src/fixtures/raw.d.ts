declare module "*?raw" {
	const text: string;
	// biome-ignore lint/style/noDefaultExport: Vite serves a `?raw` import as a default export.
	export default text;
}
