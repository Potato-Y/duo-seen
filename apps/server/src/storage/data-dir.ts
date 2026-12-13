import { randomBytes } from "node:crypto";
import { existsSync, lstatSync } from "node:fs";
import {
	mkdir,
	readdir,
	readFile,
	rename,
	rm,
	rmdir,
	stat,
	utimes,
	writeFile,
} from "node:fs/promises";
import { hostname } from "node:os";
import { join } from "node:path";
import {
	DomainError,
	type FolderPath,
	FolderPathSchema,
	folderName,
	folderNames,
	invalid,
	isInFolder,
	MAX_FOLDER_DEPTH,
	notFound,
	parentFolder,
	ROOT_FOLDER,
	type WorkbookId,
	WorkbookIdSchema,
} from "@duo-seen/core";
import * as z from "zod";

// The layout of a data directory (data-format.md): server.lock, token, workbooks/, trash/.
// Under workbooks/ every directory with a change log is a workbook, and every directory with
// neither a change log nor a manifest is a folder (ADR 0013). Only a `FolderPath` and a
// `WorkbookId` are joined onto the data directory.

const ROOT: FolderPath = FolderPathSchema.parse(ROOT_FOLDER);

function folderDir(dataDir: string, folder: FolderPath): string {
	return join(dataDir, "workbooks", ...folderNames(folder));
}

export function workbookDir(dataDir: string, folder: FolderPath, id: WorkbookId): string {
	return join(folderDir(dataDir, folder), id);
}

export function logFile(dir: string): string {
	return join(dir, "changes.jsonl");
}

type Kind = "workbook" | "folder" | "other";

function kindOf(dir: string): Kind {
	// A symbolic link is not a folder even when it points at a directory: a path through it
	// would leave the data directory. `lstat` does not follow the link.
	if (lstatSync(dir, { throwIfNoEntry: false })?.isDirectory() !== true) return "other";
	// The change log must be a file of its own. A link in its place could point anywhere, and the
	// server appends to the log and can cut its last line.
	const log = lstatSync(logFile(dir), { throwIfNoEntry: false });
	if (log !== undefined) return log.isFile() ? "workbook" : "other";
	return existsSync(join(dir, "workbook.json")) ? "other" : "folder";
}

function childOf(parent: FolderPath, name: string): FolderPath {
	return FolderPathSchema.parse(parent === ROOT_FOLDER ? name : `${parent}/${name}`);
}

function parentOf(folder: FolderPath): FolderPath {
	return FolderPathSchema.parse(parentFolder(folder));
}

function label(folder: FolderPath): string {
	return `/${folder}`;
}

/** Whether the directory of this workbook in this folder is there and holds its change log. */
export function isWorkbookAt(dataDir: string, folder: FolderPath, id: WorkbookId): boolean {
	return kindOf(workbookDir(dataDir, folder, id)) === "workbook";
}

export type Tree = {
	/** Every folder, parents before children. */
	readonly folders: FolderPath[];
	readonly workbooks: Map<WorkbookId, FolderPath>;
};

/** Reads the folders and workbooks under `workbooks/`. A second workbook with a known id is skipped. */
export async function readTree(dataDir: string): Promise<Tree> {
	const tree: Tree = { folders: [], workbooks: new Map() };
	async function visit(folder: FolderPath): Promise<void> {
		const dir = folderDir(dataDir, folder);
		const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
		entries.sort((a, b) => a.name.localeCompare(b.name));
		for (const entry of entries) {
			// A symbolic link is not followed: it could lead out of the data directory.
			if (!entry.isDirectory()) continue;
			const kind = kindOf(join(dir, entry.name));
			if (kind === "workbook") {
				const id = WorkbookIdSchema.safeParse(entry.name);
				if (!id.success) continue;
				const seen = tree.workbooks.get(id.data);
				if (seen === undefined) tree.workbooks.set(id.data, folder);
				else
					console.warn(
						`Skipped ${join(dir, entry.name)}: the workbook ${id.data} is in ${label(seen)} already.`,
					);
			} else if (kind === "folder") {
				// A name differs from its path only in normalization: macOS keeps the NFD of Finder.
				const child = FolderPathSchema.safeParse(
					folder === ROOT_FOLDER ? entry.name : `${folder}/${entry.name}`,
				);
				if (!child.success || folderName(child.data) !== entry.name.normalize("NFC")) continue;
				tree.folders.push(child.data);
				await visit(child.data);
			}
		}
	}
	await visit(ROOT);
	return tree;
}

/** The entry in `folder` whose name equals `name` without regard to case. */
async function takenName(
	dataDir: string,
	folder: FolderPath,
	name: string,
): Promise<string | undefined> {
	const names = await readdir(folderDir(dataDir, folder)).catch(() => []);
	const wanted = name.toLowerCase();
	return names.find((existing) => existing.normalize("NFC").toLowerCase() === wanted);
}

function nameTaken(folder: FolderPath, taken: string): DomainError {
	return new DomainError("conflict", `The folder ${label(folder)} has "${taken}" already.`);
}

/**
 * Creates a folder and its missing parents. Returns false when the folder exists already.
 * Throws `conflict` when a name on the path is taken by something that is not that folder.
 */
export async function makeFolder(dataDir: string, folder: FolderPath): Promise<boolean> {
	await mkdir(join(dataDir, "workbooks"), { recursive: true });
	let path = ROOT;
	let created = false;
	for (const name of folderNames(folder)) {
		const taken = await takenName(dataDir, path, name);
		const next = childOf(path, name);
		if (taken === undefined) {
			await mkdir(folderDir(dataDir, next));
			created = true;
		} else if (taken !== name || kindOf(folderDir(dataDir, next)) !== "folder") {
			throw nameTaken(path, taken);
		}
		path = next;
	}
	return created;
}

function assertFolder(dataDir: string, folder: FolderPath): void {
	if (folder === ROOT_FOLDER)
		throw new DomainError("invalid_input", "The root folder cannot change.");
	// Every directory on the path must be a real folder, not only the last one.
	const names = folderNames(folder);
	const real = names.every((_, index) => {
		const path = FolderPathSchema.parse(names.slice(0, index + 1).join("/"));
		return kindOf(folderDir(dataDir, path)) === "folder";
	});
	if (!real) throw notFound(`Unknown folder ${label(folder)}.`);
}

/** Renames or moves a folder with everything inside it. Missing parents of `to` are created. */
export async function moveFolder(dataDir: string, from: FolderPath, to: FolderPath): Promise<void> {
	assertFolder(dataDir, from);
	const inside = (await readTree(dataDir)).folders.filter((folder) => isInFolder(folder, from));
	const depth = Math.max(...inside.map((folder) => folderNames(folder).length));
	if (folderNames(to).length + depth - folderNames(from).length > MAX_FOLDER_DEPTH) {
		throw invalid(
			`Folders can nest ${MAX_FOLDER_DEPTH} levels deep, and ${label(from)} holds folders that would go deeper.`,
		);
	}
	const parent = parentOf(to);
	const taken = await takenName(dataDir, parent, folderName(to));
	// A rename that changes only the case finds the folder itself.
	const itself = parent === parentOf(from) && taken === folderName(from);
	if (taken !== undefined && !itself) throw nameTaken(parent, taken);
	await makeFolder(dataDir, parent);
	await rename(folderDir(dataDir, from), folderDir(dataDir, to));
}

const OS_FILES = new Set([".DS_Store", "Thumbs.db", "desktop.ini"]);

/** Deletes an empty folder. Throws `conflict` with what it holds otherwise. */
export async function deleteFolder(dataDir: string, folder: FolderPath): Promise<void> {
	assertFolder(dataDir, folder);
	const dir = folderDir(dataDir, folder);
	// A file that the operating system put there on its own does not make a folder hold something.
	const entries = (await readdir(dir, { withFileTypes: true })).filter(
		(entry) => !(entry.isFile() && OS_FILES.has(entry.name)),
	);
	if (entries.length > 0) {
		const held = entries.map((entry) => {
			const kind = entry.isDirectory() ? kindOf(join(dir, entry.name)) : "file";
			return `${entry.name} (${kind})`;
		});
		throw new DomainError(
			"conflict",
			`The folder ${label(folder)} is not empty. It still holds ${held.join(", ")}. Move or delete them first.`,
		);
	}
	// Remove what the check above saw and nothing else. A workbook that a file manager drops in
	// at this moment makes `rmdir` fail, and the folder stays.
	for (const name of OS_FILES) await rm(join(dir, name), { force: true });
	try {
		await rmdir(dir);
	} catch (error) {
		if (error instanceof Error && "code" in error && error.code === "ENOTEMPTY") {
			throw new DomainError("conflict", `The folder ${label(folder)} is not empty.`);
		}
		throw error;
	}
}

/** Creates an empty workbook folder in `folder`, and the folder when it is missing. */
export async function createWorkbookDir(
	dataDir: string,
	folder: FolderPath,
	id: WorkbookId,
): Promise<string> {
	await makeFolder(dataDir, folder);
	const taken = await takenName(dataDir, folder, id);
	if (taken !== undefined) throw nameTaken(folder, taken);
	const dir = workbookDir(dataDir, folder, id);
	await mkdir(dir);
	return dir;
}

/** Moves a workbook folder unchanged into another folder, which is created when it is missing. */
export async function moveWorkbookDir(
	dataDir: string,
	id: WorkbookId,
	from: FolderPath,
	to: FolderPath,
): Promise<void> {
	if (from === to) {
		throw new DomainError("conflict", `The workbook ${id} is in ${label(to)} already.`);
	}
	const taken = await takenName(dataDir, to, id);
	if (taken !== undefined) throw nameTaken(to, taken);
	await makeFolder(dataDir, to);
	await rename(workbookDir(dataDir, from, id), workbookDir(dataDir, to, id));
}

/** Moves a workbook folder unchanged to `trash/<id>-<ts>/`. */
export async function moveToTrash(
	dataDir: string,
	folder: FolderPath,
	id: WorkbookId,
	ts: string,
): Promise<void> {
	await mkdir(join(dataDir, "trash"), { recursive: true });
	const stamp = ts.replace(/[-:.]/g, "");
	await rename(workbookDir(dataDir, folder, id), join(dataDir, "trash", `${id}-${stamp}`));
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

const LockSchema = z.object({
	pid: z.int(),
	host: z.string(),
	port: z.int(),
	startedAt: z.string(),
});

/** A running server refreshes its lock this often. */
const HEARTBEAT_MS = 5000;
/** A lock from another host that was not refreshed for this long is abandoned. */
const STALE_MS = 3 * HEARTBEAT_MS;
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

/** Whether the server that wrote the lock may still be running. */
async function isHeld(file: string, held: Lock): Promise<boolean> {
	if (held.host === hostname()) {
		// The same pid is this process's own predecessor: pid 1 of a restarted container.
		return held.pid !== process.pid && isAlive(held.pid);
	}
	// Another machine or container shares the directory. Its pid means nothing here, so the
	// time of its last refresh decides.
	const age = Date.now() - (await stat(file)).mtimeMs;
	return age < STALE_MS;
}

/**
 * Takes `server.lock` so that one process writes the data directory (ADR 0005). A lock whose
 * server is gone is replaced. A live one throws an error that names its pid, host, and port.
 */
export async function acquireLock(
	dataDir: string,
	port: number,
): Promise<{ setPort(port: number): Promise<void>; release(): Promise<void> }> {
	await mkdir(dataDir, { recursive: true });
	const file = join(dataDir, "server.lock");
	const lock: Lock = {
		pid: process.pid,
		host: hostname(),
		port,
		startedAt: new Date().toISOString(),
	};
	for (;;) {
		try {
			await writeFile(file, JSON.stringify(lock), { flag: "wx" });
			break;
		} catch (error) {
			if (!(error instanceof Error && "code" in error && error.code === "EEXIST")) throw error;
		}
		const held = await readLock(file);
		if (held !== undefined && (await isHeld(file, held))) {
			throw new Error(
				`Another duo-seen server (pid ${held.pid} on ${held.host}, port ${held.port}) uses the data directory ${dataDir}. Stop it first. If it is gone, start again in ${STALE_MS / 1000} seconds.`,
			);
		}
		await rm(file, { force: true });
	}
	const heartbeat = setInterval(() => {
		const now = new Date();
		utimes(file, now, now).catch(() => {});
	}, HEARTBEAT_MS);
	heartbeat.unref();
	return {
		async setPort(actual) {
			await writeFile(file, JSON.stringify({ ...lock, port: actual }));
		},
		async release() {
			clearInterval(heartbeat);
			const held = await readLock(file);
			if (held?.pid === process.pid && held.host === lock.host) await rm(file, { force: true });
		},
	};
}
