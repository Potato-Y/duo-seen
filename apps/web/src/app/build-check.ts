/**
 * The entry script of this page, when the app server built and served it. `null` under the Vite
 * dev server, which serves source files.
 */
export function ownBuild(scriptSrc: string | null): string | null {
	return /\/assets\/([\w.-]+\.js)$/.exec(scriptSrc ?? "")?.[1] ?? null;
}

/**
 * Whether the page and the server process are from the same build. `served` is what the server
 * reports: the entry script that it started with, `null` without a web build, and `undefined`
 * from a server that is older than this check.
 */
export function isSameBuild(own: string | null, served: string | null | undefined): boolean {
	return own === null || own === served;
}
