import { createHash, timingSafeEqual } from "node:crypto";
import type { Context, MiddlewareHandler } from "hono";
import { getCookie, setCookie } from "hono/cookie";

// The checks in front of every route, `/mcp` and static files included (ADR 0011).

export type GuardOptions = {
	/** Whether a `Host` header names this server. */
	readonly isAllowedHost: (host: string) => boolean;
	/** Origins besides the server's own, from `DUO_SEEN_ALLOWED_ORIGINS`. */
	readonly allowedOrigins: ReadonlySet<string>;
	/** The access token when the server requires one. */
	readonly token: string | undefined;
};

export const TOKEN_COOKIE = "duo_seen_token";

function reject(c: Context, status: 401 | 403 | 415, code: string, message: string): Response {
	return c.json({ error: { code, message } }, status);
}

function sameToken(given: string, expected: string): boolean {
	const digest = (text: string) => createHash("sha256").update(text).digest();
	return timingSafeEqual(digest(given), digest(expected));
}

function isSameHost(origin: string, host: string): boolean {
	try {
		return new URL(origin).host === host;
	} catch {
		return false;
	}
}

function tokenOf(c: Context): { value: string | undefined; fromQuery: boolean } {
	const bearer = /^Bearer\s+(\S+)$/i.exec(c.req.header("authorization") ?? "")?.[1];
	if (bearer !== undefined) return { value: bearer, fromQuery: false };
	const query = c.req.query("token");
	if (query !== undefined) return { value: query, fromQuery: true };
	return { value: getCookie(c, TOKEN_COOKIE), fromQuery: false };
}

export function guard(options: GuardOptions): MiddlewareHandler {
	return async (c, next) => {
		const host = c.req.header("host") ?? "";
		if (!options.isAllowedHost(host)) {
			return reject(c, 403, "forbidden", `The Host "${host}" does not name this server.`);
		}
		const origin = c.req.header("origin");
		if (origin !== undefined && !isSameHost(origin, host) && !options.allowedOrigins.has(origin)) {
			return reject(c, 403, "forbidden", `The Origin "${origin}" is not allowed.`);
		}
		if (options.token !== undefined) {
			const token = tokenOf(c);
			if (token.value === undefined || !sameToken(token.value, options.token)) {
				return reject(c, 401, "unauthorized", "This server needs the access token.");
			}
			const isPage = c.req.method === "GET" && !/^\/(api|mcp)(\/|$)/.test(c.req.path);
			if (token.fromQuery && isPage) {
				setCookie(c, TOKEN_COOKIE, token.value, { httpOnly: true, sameSite: "Strict", path: "/" });
			}
		}
		const hasBody = !["GET", "HEAD", "OPTIONS", "DELETE"].includes(c.req.method);
		if (hasBody && !/^application\/json\b/i.test(c.req.header("content-type") ?? "")) {
			return reject(c, 415, "invalid_input", "Send the body as Content-Type: application/json.");
		}
		await next();
	};
}
