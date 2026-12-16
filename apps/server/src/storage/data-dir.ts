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
	type Actor,
	ActorSchema,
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
	replay,
	type WorkbookId,
	WorkbookIdSchema,
} from "@duo-seen/core";
import * as z from "zod";
import { readLog } from "./log.ts";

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

/**
 * The workbooks in a folder and in the folders inside it, each with the folder that holds it.
 * Throws `conflict` when the tree holds anything else: a folder delete removes only what is ours.
 */
export async function folderContents(
	dataDir: string,
	folder: FolderPath,
): Promise<Map<WorkbookId, FolderPath>> {
	assertFolder(dataDir, folder);
	const workbooks = new Map<WorkbookId, FolderPath>();
	const foreign: string[] = [];
	async function visit(path: FolderPath): Promise<void> {
		const dir = folderDir(dataDir, path);
		for (const entry of await readdir(dir, { withFileTypes: true })) {
			// A file that the operating system put there on its own does not make a folder hold something.
			if (entry.isFile() && OS_FILES.has(entry.name)) continue;
			const kind = entry.isDirectory() ? kindOf(join(dir, entry.name)) : "other";
			const id = WorkbookIdSchema.safeParse(entry.name);
			const child = FolderPathSchema.safeParse(`${path}/${entry.name}`);
			if (kind === "workbook" && id.success && !workbooks.has(id.data)) {
				workbooks.set(id.data, path);
			} else if (
				kind === "folder" &&
				child.success &&
				folderName(child.data) === entry.name.normalize("NFC")
			) {
				await visit(child.data);
			} else {
				foreign.push(`${label(path)}/${entry.name}`);
			}
		}
	}
	await visit(folder);
	if (foreign.length > 0) {
		throw new DomainError(
			"conflict",
			`The folder ${label(folder)} holds ${foreign.join(", ")}, which is not a workbook or a folder. Move or delete it first.`,
		);
	}
	return workbooks;
}

/** Removes a folder that holds only folders and files of the operating system, deepest first. */
async function removeEmptyTree(dir: string): Promise<void> {
	for (const entry of await readdir(dir, { withFileTypes: true })) {
		if (entry.isDirectory()) await removeEmptyTree(join(dir, entry.name));
	}
	for (const name of OS_FILES) await rm(join(dir, name), { force: true });
	await rmdir(dir);
}

/** Deletes a folder and the folders inside it, once they hold no workbook. */
export async function deleteFolder(dataDir: string, folder: FolderPath): Promise<void> {
	assertFolder(dataDir, folder);
	try {
		await removeEmptyTree(folderDir(dataDir, folder));
	} catch (error) {
		// Something that a file manager dropped in after the check makes `rmdir` fail, and it stays.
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

// The trash (ADR 0017): `trash/<id>-<ts>/` is a workbook directory, moved unchanged, and
// `trash/<id>-<ts>.json` is its record. `<ts>` is the time of the delete without `-`, `:`, and `.`.

const TrashRecordSchema = z.object({
	id: WorkbookIdSchema,
	title: z.string(),
	folder: FolderPathSchema,
	deletedAt: z.string(),
	actor: ActorSchema,
	reason: z.string().nullable(),
});
export type TrashRecord = z.infer<typeof TrashRecordSchema>;

/** A workbook in the trash. An entry from before trash records has no actor. */
export type TrashEntry = Omit<TrashRecord, "actor"> & { readonly actor: Actor | null };

const TRASH_NAME = /^(.+)-(\d{8}T\d{9}Z)$/;
const STAMP = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(\d{3})Z$/;

function trashPath(dataDir: string, name: string): string {
	return join(dataDir, "trash", name);
}

function recordPath(dataDir: string, name: string): string {
	return join(dataDir, "trash", `${name}.json`);
}

type TrashDir = { readonly id: WorkbookId; readonly name: string; readonly deletedAt: string };

/** The newest directory of each workbook id in the trash, newest first. */
async function trashDirs(dataDir: string): Promise<TrashDir[]> {
	const newest = new Map<WorkbookId, TrashDir>();
	for (const name of await readdir(join(dataDir, "trash")).catch(() => [])) {
		const [, idText, stamp] = TRASH_NAME.exec(name) ?? [];
		const id = WorkbookIdSchema.safeParse(idText);
		if (stamp === undefined || !id.success || kindOf(trashPath(dataDir, name)) !== "workbook") {
			continue;
		}
		const deletedAt = stamp.replace(STAMP, "$1-$2-$3T$4:$5:$6.$7Z");
		const seen = newest.get(id.data);
		if (seen === undefined || seen.deletedAt < deletedAt) {
			newest.set(id.data, { id: id.data, name, deletedAt });
		}
	}
	return [...newest.values()].sort((a, b) => b.deletedAt.localeCompare(a.deletedAt));
}

async function trashDirOf(dataDir: string, id: WorkbookId): Promise<TrashDir> {
	const dir = (await trashDirs(dataDir)).find((entry) => entry.id === id);
	if (dir === undefined) throw notFound(`The trash holds no workbook "${id}".`);
	return dir;
}

async function readRecord(dataDir: string, name: string): Promise<TrashRecord | undefined> {
	try {
		const parsed = TrashRecordSchema.safeParse(
			JSON.parse(await readFile(recordPath(dataDir, name), "utf8")),
		);
		return parsed.success ? parsed.data : undefined;
	} catch {
		return undefined;
	}
}

/** The workbooks in the trash, newest first. */
export async function readTrash(dataDir: string): Promise<TrashEntry[]> {
	return Promise.all(
		(await trashDirs(dataDir)).map(async ({ id, name, deletedAt }): Promise<TrashEntry> => {
			const record = await readRecord(dataDir, name);
			if (record !== undefined) return record;
			// An entry from before trash records: the title comes from its log. A damaged log must not
			// hide the other entries, so it shows the id.
			const title = await readLog(logFile(trashPath(dataDir, name))).then(
				(changes) => replay(id, changes).title,
				() => id,
			);
			return { id, title, folder: ROOT, deletedAt, actor: null, reason: null };
		}),
	);
}

/**
 * Moves workbook folders unchanged to the trash, each after its record. Refuses before anything
 * moves when the trash holds one of the ids already, so an id is there at most once.
 */
export async function moveToTrash(dataDir: string, records: readonly TrashRecord[]): Promise<void> {
	const inTrash = new Set((await trashDirs(dataDir)).map((dir) => dir.id));
	const twice = records.find((record) => inTrash.has(record.id));
	if (twice !== undefined) {
		throw new DomainError(
			"conflict",
			`The trash holds the workbook ${twice.id} already. Restore it or delete it for good first.`,
		);
	}
	await mkdir(join(dataDir, "trash"), { recursive: true });
	for (const record of records) {
		const name = `${record.id}-${record.deletedAt.replace(/[-:.]/g, "")}`;
		// The record goes first: a crash before the move leaves a record without its directory,
		// which the trash ignores, and the workbook stays where it was.
		await writeFile(recordPath(dataDir, name), `${JSON.stringify(record)}\n`);
		await rename(workbookDir(dataDir, record.folder, record.id), trashPath(dataDir, name));
	}
}

/**
 * Moves a workbook from the trash into `folder`, or into the folder it was in. A missing folder
 * is created. Returns the folder.
 */
export async function restoreFromTrash(
	dataDir: string,
	id: WorkbookId,
	folder: FolderPath | undefined,
): Promise<FolderPath> {
	const { name } = await trashDirOf(dataDir, id);
	const seen = (await readTree(dataDir)).workbooks.get(id);
	if (seen !== undefined) {
		throw new DomainError("conflict", `The workbook ${id} is in ${label(seen)} already.`);
	}
	const to = folder ?? (await readRecord(dataDir, name))?.folder ?? ROOT;
	const taken = await takenName(dataDir, to, id);
	if (taken !== undefined) throw nameTaken(to, taken);
	await makeFolder(dataDir, to);
	// The directory moves first: a crash after it leaves only a record, which the trash ignores.
	await rename(trashPath(dataDir, name), workbookDir(dataDir, to, id));
	await rm(recordPath(dataDir, name), { force: true });
	return to;
}

/** Deletes a workbook in the trash for good: its directory and its record. */
export async function purgeFromTrash(dataDir: string, id: WorkbookId): Promise<void> {
	const { name } = await trashDirOf(dataDir, id);
	await rm(trashPath(dataDir, name), { recursive: true, force: true });
	await rm(recordPath(dataDir, name), { force: true });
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
