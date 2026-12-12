import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import * as z from "zod";

// Flags and environment variables, as listed in the Configuration table of workflow.md.

export type Config = {
	readonly port: number;
	readonly host: string;
	readonly dataDir: string;
	readonly requireToken: boolean;
	/** `DUO_SEEN_TOKEN`: replaces the token stored in the data directory. */
	readonly token: string | undefined;
	readonly allowedOrigins: readonly string[];
};

export type Command =
	| { readonly kind: "help" }
	| { readonly kind: "version" }
	| { readonly kind: "run"; readonly config: Config };

export const HELP = `Usage: duo-seen [options]

Serves workbooks to a browser and to AI agents over MCP.

Options:
  --port <n>         Port to listen on. Env DUO_SEEN_PORT. Default 4820.
  --host <address>   Address to listen on. Env DUO_SEEN_HOST. Default 127.0.0.1.
  --data-dir <path>  Where workbooks are stored. Env DUO_SEEN_DATA_DIR. Default ~/duo-seen.
  --require-token    Require the access token also on loopback. Env DUO_SEEN_REQUIRE_TOKEN=1.
                     Always on when the host is not a loopback address.
  -h, --help         Show this help.
  -v, --version      Show the version.

Environment:
  DUO_SEEN_TOKEN            Use this token instead of the one in the data directory.
  DUO_SEEN_ALLOWED_ORIGINS  Comma-separated extra origins, e.g. http://localhost:5173.
`;

const Port = z.coerce.number().int().min(0).max(65535);
const Origin = z.url().transform((url) => new URL(url).origin);

export function isLoopback(host: string): boolean {
	return host === "localhost" || host === "::1" || /^127\.\d+\.\d+\.\d+$/.test(host);
}

function isWildcard(host: string): boolean {
	return host === "0.0.0.0" || host === "::";
}

/** The host part of a URL that reaches `host`, for printing. */
export function urlHost(host: string, port: number): string {
	const name = isWildcard(host) ? "localhost" : host.includes(":") ? `[${host}]` : host;
	return `${name}:${port}`;
}

/**
 * Whether a `Host` header names this server: the listen address with its port, any address when
 * the server listens on all of them, or the host of an allowed origin.
 */
export function hostChecker(config: Config, port: number): (host: string) => boolean {
	if (isWildcard(config.host)) return () => true;
	const own = isLoopback(config.host)
		? ["localhost", "127.0.0.1", "[::1]"].map((name) => `${name}:${port}`)
		: [urlHost(config.host, port)];
	const allowed = new Set([...own, ...config.allowedOrigins.map((origin) => new URL(origin).host)]);
	return (host) => allowed.has(host.toLowerCase());
}

function parse<T>(schema: z.ZodType<T>, value: unknown, name: string): T {
	const result = schema.safeParse(value);
	if (!result.success) throw new Error(`Invalid ${name}: ${JSON.stringify(value)}.`);
	return result.data;
}

export function parseCommand(argv: readonly string[], env: NodeJS.ProcessEnv): Command {
	const { values } = parseArgs({
		args: [...argv],
		options: {
			port: { type: "string" },
			host: { type: "string" },
			"data-dir": { type: "string" },
			"require-token": { type: "boolean" },
			help: { type: "boolean", short: "h" },
			version: { type: "boolean", short: "v" },
		},
	});
	if (values.help === true) return { kind: "help" };
	if (values.version === true) return { kind: "version" };

	const host = values.host ?? env.DUO_SEEN_HOST ?? "127.0.0.1";
	const origins = (env.DUO_SEEN_ALLOWED_ORIGINS ?? "")
		.split(",")
		.map((origin) => origin.trim())
		.filter((origin) => origin !== "");
	const token = env.DUO_SEEN_TOKEN?.trim();
	return {
		kind: "run",
		config: {
			port: parse(Port, values.port ?? env.DUO_SEEN_PORT ?? "4820", "port"),
			host,
			dataDir: resolve(values["data-dir"] ?? env.DUO_SEEN_DATA_DIR ?? join(homedir(), "duo-seen")),
			requireToken:
				values["require-token"] === true || env.DUO_SEEN_REQUIRE_TOKEN === "1" || !isLoopback(host),
			token: token === "" ? undefined : token,
			allowedOrigins: origins.map((origin) =>
				parse(Origin, origin, "origin in DUO_SEEN_ALLOWED_ORIGINS"),
			),
		},
	};
}
