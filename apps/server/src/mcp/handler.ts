import { CLIENT_INFO_META_KEY, createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import * as z from "zod";
import type { Caller, WorkbookService } from "../service/workbook-service.ts";
import { registerReadTools } from "./read-tools.ts";
import { registerWriteTools } from "./write-tools.ts";

const INSTRUCTIONS =
	"duo-seen holds workbooks that a person edits in a browser while you edit them here. In a message, duo-seen:<id> names the workbook with that id. Call get_workbook first to learn the sheets and columns. Read only the columns and rows you need with read_rows. Give every write a specific reason: the person reads it in the timeline. To see what the person changed, call get_changes with since_rev set to the last rev you saw.";

const MAX_AGENT_NAME = 60;

const ClientInfo = z.object({
	mcpReq: z.object({
		envelope: z.object({ [CLIENT_INFO_META_KEY]: z.object({ name: z.string().min(1) }) }),
	}),
});

/**
 * The agent's name for the timeline: the `agent` query parameter of the MCP URL, then the
 * client name in the request envelope, then `agent` (ADR 0008). It is a label and grants nothing.
 */
function agentName(request: Request | undefined, ctx: unknown): string {
	const fromUrl = request === undefined ? null : new URL(request.url).searchParams.get("agent");
	const fromClient = ClientInfo.safeParse(ctx);
	const name =
		fromUrl?.trim() ||
		(fromClient.success ? fromClient.data.mcpReq.envelope[CLIENT_INFO_META_KEY].name.trim() : "") ||
		"agent";
	return name.slice(0, MAX_AGENT_NAME);
}

/**
 * The MCP endpoint: a stateless handler that builds one `McpServer` per request (ADR 0008).
 * `tokenRequired` tells an agent to send the token when it fetches an export URL.
 */
export function createMcpEndpoint(
	service: WorkbookService,
	version: string,
	tokenRequired: boolean,
) {
	return createMcpHandler(({ requestInfo }) => {
		// An export URL names this server as the agent reached it.
		const origin = requestInfo === undefined ? "" : new URL(requestInfo.url).origin;
		const server = new McpServer({ name: "duo-seen", version }, { instructions: INSTRUCTIONS });
		// A request that reached this handler passed the guard. It is an agent, which may do what the
		// owner does except delete for good (ADR 0011, ADR 0017).
		const caller = (ctx: unknown): Caller => ({
			actor: { kind: "agent", name: agentName(requestInfo, ctx) },
			role: "agent",
		});
		registerReadTools(server, service, caller, { origin, tokenRequired });
		registerWriteTools(server, service, caller);
		return server;
	});
}
