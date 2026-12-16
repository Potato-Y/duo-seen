import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DomainError } from "@duo-seen/core";
import { afterEach, beforeEach, expect, it } from "vitest";
import { WorkbookStore } from "../store/workbook-store.ts";
import { type Caller, createWorkbookService } from "./workbook-service.ts";

// No HTTP route or MCP tool lets an agent delete for good, so this calls the service that both share.

const OWNER: Caller = { actor: { kind: "user", name: "owner" }, role: "owner" };
const AGENT: Caller = { actor: { kind: "agent", name: "claude-code" }, role: "agent" };

let dataDir: string;

beforeEach(async () => {
	dataDir = await mkdtemp(join(tmpdir(), "duo-seen-service-"));
});

afterEach(async () => {
	await rm(dataDir, { recursive: true, force: true });
});

it("lets the owner delete a workbook in the trash for good, and refuses an agent", async () => {
	const service = createWorkbookService(new WorkbookStore(dataDir));
	const { id } = await service.createWorkbook(AGENT, { title: "Notes", reason: "Start notes" });
	await service.deleteWorkbook(AGENT, id, "A duplicate of another workbook");

	const refused = await service.purgeWorkbook(AGENT, id).catch((error: unknown) => error);
	expect(refused).toBeInstanceOf(DomainError);
	expect(refused).toMatchObject({ code: "forbidden" });
	expect(await service.listTrash(OWNER)).toMatchObject([
		{ id, actor: AGENT.actor, reason: "A duplicate of another workbook" },
	]);

	await service.purgeWorkbook(OWNER, id);
	expect(await service.listTrash(OWNER)).toEqual([]);
});

it("refuses a delete by an agent without a reason, and keeps the workbook", async () => {
	const service = createWorkbookService(new WorkbookStore(dataDir));
	const { id } = await service.createWorkbook(AGENT, { title: "Notes", reason: "Start notes" });
	const refused = await service.deleteWorkbook(AGENT, id, " ").catch((error: unknown) => error);
	expect(refused).toMatchObject({ code: "invalid_input" });
	expect((await service.listWorkbooks(OWNER)).workbooks).toMatchObject([{ id }]);
});
