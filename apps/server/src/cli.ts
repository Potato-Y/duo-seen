#!/usr/bin/env node
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { serve } from "@hono/node-server";
import pkg from "../package.json" with { type: "json" };
import { HELP, hostChecker, parseCommand, urlHost } from "./config.ts";
import { createApp } from "./http/app.ts";
import { createMcpEndpoint } from "./mcp/handler.ts";
import { createWorkbookService } from "./service/workbook-service.ts";
import { acquireLock, readOrCreateToken } from "./storage/data-dir.ts";
import { WorkbookStore } from "./store/workbook-store.ts";

async function main(): Promise<void> {
	const command = parseCommand(process.argv.slice(2), process.env);
	if (command.kind === "help") return void process.stdout.write(HELP);
	if (command.kind === "version") return void console.log(pkg.version);
	const { config } = command;

	const lock = await acquireLock(config.dataDir, config.port);
	const stored = await readOrCreateToken(config.dataDir);
	const token = config.requireToken ? (config.token ?? stored) : undefined;
	const service = createWorkbookService(new WorkbookStore(config.dataDir));
	const mcp = createMcpEndpoint(service, pkg.version, token !== undefined);
	// The web build sits in `public/` next to the running file: dist/public in the package.
	const publicDir = fileURLToPath(new URL("./public", import.meta.url));
	// The entry script of the web build that this process started with. A page compares it with
	// its own script, so a page and a server from different builds notice each other.
	const webBuild = existsSync(publicDir)
		? (/assets\/([\w.-]+\.js)/.exec(readFileSync(`${publicDir}/index.html`, "utf8"))?.[1] ?? null)
		: null;
	let isAllowedHost = (_host: string) => false;

	const app = createApp({
		service,
		mcp: (request) => mcp.fetch(request),
		publicDir: existsSync(publicDir) ? publicDir : undefined,
		version: pkg.version,
		webBuild,
		token,
		allowedOrigins: new Set(config.allowedOrigins),
		isAllowedHost: (host) => isAllowedHost(host),
	});

	const server = serve({ fetch: app.fetch, port: config.port, hostname: config.host }, (info) => {
		isAllowedHost = hostChecker(config, info.port);
		lock.setPort(info.port).catch((error: unknown) => console.error(error));
		const base = `http://${urlHost(config.host, info.port)}`;
		const query = token === undefined ? "" : `?token=${encodeURIComponent(token)}`;
		const lines = [
			`duo-seen ${pkg.version}`,
			`Data: ${config.dataDir}`,
			`Web:  ${base}/${query}`,
			`MCP:  ${base}/mcp`,
		];
		if (token !== undefined)
			lines.push(`Token: ${token} (send it as "Authorization: Bearer <token>")`);
		console.log(lines.join("\n"));
	});

	const stop = async (code: number) => {
		await lock.release();
		process.exit(code);
	};
	server.on("error", (error) => {
		console.error(`Could not listen on ${urlHost(config.host, config.port)}: ${error.message}`);
		void stop(1);
	});
	process.on("SIGINT", () => void stop(0));
	process.on("SIGTERM", () => void stop(0));
}

main().catch((error: unknown) => {
	console.error(error instanceof Error ? error.message : error);
	process.exit(1);
});
