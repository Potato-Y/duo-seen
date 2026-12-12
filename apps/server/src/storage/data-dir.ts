import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { type WorkbookId, WorkbookIdSchema } from "@duo-seen/core";
import * as z from "zod";

// The layout of a data directory (data-format.md): server.lock, token, workbooks/, trash/.

export function workbookDir(dataDir: string, id: WorkbookId): string {
	return join(dataDir, "workbooks", id);
}

export function logFile(dataDir: string, id: WorkbookId): string {
	return join(workbookDir(dataDir, id), "changes.jsonl");
}

export function hasWorkbook(dataDir: string, id: WorkbookId): boolean {
	return existsSync(logFile(dataDir, id));
}

/** The ids of every workbook folder that holds a change log. */
export async function listWorkbookIds(dataDir: string): Promise<WorkbookId[]> {
	const names = await readdir(join(dataDir, "workbooks")).catch(() => []);
	return names.flatMap((name) => {
		const id = WorkbookIdSchema.safeParse(name);
		return id.success && hasWorkbook(dataDir, id.data) ? [id.data] : [];
	});
}

/** Creates an empty workbook folder. Returns false when the folder exists already. */
export async function createWorkbookDir(dataDir: string, id: WorkbookId): Promise<boolean> {
	await mkdir(join(dataDir, "workbooks"), { recursive: true });
	try {
		await mkdir(workbookDir(dataDir, id));
		return true;
	} catch (error) {
		if (error instanceof Error && "code" in error && error.code === "EEXIST") return false;
		throw error;
	}
}

/** Moves a workbook folder unchanged to `trash/<id>-<ts>/`. */
export async function moveToTrash(dataDir: string, id: WorkbookId, ts: string): Promise<void> {
	await mkdir(join(dataDir, "trash"), { recursive: true });
	const stamp = ts.replace(/[-:.]/g, "");
	await rename(workbookDir(dataDir, id), join(dataDir, "trash", `${id}-${stamp}`));
}

/** The access token, created with mode 0600 on first start. */
export async function readOrCreateToken(dataDir: string): Promise<string> {
	const file = join(dataDir, "token");
	const stored = await readFile(file, "utf8").catch(() => "");
	if (stored.trim() !== "") return stored.trim();
	const token = randomBytes(24).toString("base64url");
	await writeFile(file, `${token}\n`, { mode: 0o600 });
	return token;
}

const LockSchema = z.object({ pid: z.int(), port: z.int(), startedAt: z.string() });
type Lock = z.infer<typeof LockSchema>;

function isAlive(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return true;
	} catch (error) {
		// EPERM: the process exists but belongs to another user.
		return error instanceof Error && "code" in error && error.code === "EPERM";
	}
}

async function readLock(file: string): Promise<Lock | undefined> {
	try {
		return LockSchema.parse(JSON.parse(await readFile(file, "utf8")));
	} catch {
		return undefined;
	}
}

/**
 * Takes `server.lock` so that one process writes the data directory (ADR 0005). A lock whose
 * process is gone is replaced. A live one throws an error that names its pid and port.
 */
export async function acquireLock(
	dataDir: string,
	port: number,
): Promise<{ setPort(port: number): Promise<void>; release(): Promise<void> }> {
	await mkdir(dataDir, { recursive: true });
	const file = join(dataDir, "server.lock");
	const lock: Lock = { pid: process.pid, port, startedAt: new Date().toISOString() };
	for (;;) {
		try {
			await writeFile(file, JSON.stringify(lock), { flag: "wx" });
			break;
		} catch (error) {
			if (!(error instanceof Error && "code" in error && error.code === "EEXIST")) throw error;
		}
		const held = await readLock(file);
		// The same pid is a leftover of an earlier run, for example pid 1 in a container.
		if (held !== undefined && held.pid !== process.pid && isAlive(held.pid)) {
			throw new Error(
				`Another duo-seen server (pid ${held.pid}, port ${held.port}) uses the data directory ${dataDir}. Stop it first.`,
			);
		}
		await rm(file, { force: true });
	}
	return {
		async setPort(actual) {
			await writeFile(file, JSON.stringify({ ...lock, port: actual }));
		},
		async release() {
			if ((await readLock(file))?.pid === process.pid) await rm(file, { force: true });
		},
	};
}
