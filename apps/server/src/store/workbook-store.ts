import {
	type Actor,
	applyChange,
	type Change,
	DomainError,
	type Draft,
	type FolderPath,
	notFound,
	replay,
	type Workbook,
	type WorkbookId,
} from "@duo-seen/core";
import {
	createWorkbookDir,
	deleteFolder,
	folderContents,
	isWorkbookAt,
	logFile,
	makeFolder,
	moveFolder,
	moveToTrash,
	moveWorkbookDir,
	purgeFromTrash,
	readTrash,
	readTree,
	restoreFromTrash,
	type TrashEntry,
	type Tree,
	workbookDir,
} from "../storage/data-dir.ts";
import { appendChange, readLog } from "../storage/log.ts";
import { syncSnapshot } from "../storage/snapshot.ts";

export type ChangeListener = (change: Change) => void;
/** Called when the tree of folders and workbooks changes. */
export type LibraryListener = () => void;

/** What a write sees: the current state and every change so far. */
export type History = { readonly state: Workbook; readonly changes: readonly Change[] };

export type { TrashEntry };

/** Who sent a workbook to the trash and why, for its trash record (ADR 0017). */
export type Deletion = { readonly actor: Actor; readonly reason: string | null };

/** A draft and the envelope fields that the caller decides. `rev` and `ts` come from the store. */
export type ChangeDraft = Draft & Pick<Change, "actor" | "reason" | "restore">;

/** Puts the fields in the order of data-format.md, so a person reads the log line easily. */
function changeOf(rev: number, ts: string, draft: ChangeDraft): Change {
	const { actor, reason, ops, names, restore } = draft;
	return { rev, ts, actor, reason, ops, names, ...(restore === undefined ? {} : { restore }) };
}

type Entry = {
	state: Workbook;
	changes: Change[];
	/** The state of the last successful snapshot sync. */
	synced: Workbook | undefined;
	/** The end of the write queue (ADR 0005). */
	tail: Promise<unknown>;
	readonly listeners: Set<ChangeListener>;
};

/**
 * Work inside a workbook folder shares the tree. A change to the tree waits for that work and
 * runs alone, so no folder moves while a write is between `prepare` and the end of its snapshot
 * sync (ADR 0013). Never take it while holding it: a waiting change would wait forever.
 */
function createTreeLock() {
	let sharing = 0;
	let drained: (() => void) | undefined;
	/** Set while a change to the tree waits or runs. */
	let gate: Promise<void> | undefined;
	let tail: Promise<unknown> = Promise.resolve();

	async function shared<T>(run: () => Promise<T>): Promise<T> {
		while (gate !== undefined) await gate;
		sharing += 1;
		try {
			return await run();
		} finally {
			sharing -= 1;
			if (sharing === 0) drained?.();
		}
	}

	function exclusive<T>(run: () => Promise<T>): Promise<T> {
		const result = tail.then(async () => {
			let open = () => {};
			gate = new Promise<void>((resolve) => {
				open = resolve;
			});
			try {
				if (sharing > 0) {
					await new Promise<void>((resolve) => {
						drained = resolve;
					});
				}
				return await run();
			} finally {
				drained = undefined;
				gate = undefined;
				open();
			}
		});
		tail = result.catch(() => undefined);
		return result;
	}

	return { shared, exclusive };
}

/** Workbook state in memory, one write queue per workbook, and the subscribers to its changes. */
export class WorkbookStore {
	readonly #dataDir: string;
	readonly #entries = new Map<WorkbookId, Promise<Entry>>();
	readonly #lock = createTreeLock();
	readonly #libraryListeners = new Set<LibraryListener>();
	/** Where each workbook was at the last read of the tree. */
	#folders = new Map<WorkbookId, FolderPath>();

	constructor(dataDir: string) {
		this.#dataDir = dataDir;
	}

	async #readTree(): Promise<Tree> {
		const tree = await readTree(this.#dataDir);
		// A person may keep a copy of a workbook directory elsewhere in the tree. A workbook stays
		// where the server already uses it for as long as that directory is there, so its writes
		// never switch to the copy.
		for (const [id, known] of this.#folders) {
			const found = tree.workbooks.get(id);
			if (found !== undefined && found !== known && isWorkbookAt(this.#dataDir, known, id)) {
				tree.workbooks.set(id, known);
			}
		}
		this.#folders = tree.workbooks;
		return tree;
	}

	/** The folder of a workbook now. A person may have moved it outside the app. */
	async #locate(id: WorkbookId): Promise<FolderPath> {
		const known = this.#folders.get(id);
		if (known !== undefined && isWorkbookAt(this.#dataDir, known, id)) return known;
		const found = (await this.#readTree()).workbooks.get(id);
		if (found === undefined) throw notFound(`Unknown workbook "${id}".`);
		return found;
	}

	async #dir(id: WorkbookId): Promise<string> {
		return workbookDir(this.#dataDir, await this.#locate(id), id);
	}

	#load(id: WorkbookId): Promise<Entry> {
		let entry = this.#entries.get(id);
		if (entry === undefined) {
			entry = this.#read(id);
			this.#entries.set(id, entry);
			// A failed load is retried on the next use.
			entry.catch(() => this.#entries.delete(id));
		}
		return entry;
	}

	#read(id: WorkbookId): Promise<Entry> {
		return this.#lock.shared(async () => {
			const dir = await this.#dir(id);
			const changes = await readLog(logFile(dir));
			const state = replay(id, changes);
			const entry: Entry = {
				state,
				changes,
				synced: undefined,
				tail: Promise.resolve(),
				listeners: new Set(),
			};
			await this.#sync(dir, entry);
			return entry;
		});
	}

	async #sync(dir: string, entry: Entry): Promise<void> {
		const state = entry.state;
		try {
			await syncSnapshot(dir, state, entry.synced);
			entry.synced = state;
		} catch (error) {
			// The change is in the log already. The next sync rewrites what this one missed.
			console.error(`Could not write the generated files of ${state.id}:`, error);
		}
	}

	#libraryChanged(): void {
		for (const listener of this.#libraryListeners) listener();
	}

	async get(id: WorkbookId): Promise<History> {
		return this.#load(id);
	}

	/** The folder that holds the workbook. */
	locate(id: WorkbookId): Promise<FolderPath> {
		return this.#lock.shared(() => this.#locate(id));
	}

	// shortcut: listing loads every workbook into memory, fine for hundreds of workbooks; keep a summary file when lists get slow.
	/** Reads the tree again, so a reorganization made outside the app shows up. */
	async list(): Promise<{
		folders: FolderPath[];
		workbooks: { state: Workbook; folder: FolderPath }[];
	}> {
		const tree = await this.#lock.shared(() => this.#readTree());
		const located = [...tree.workbooks];
		const results = await Promise.allSettled(located.map(([id]) => this.#load(id)));
		const workbooks = results.flatMap((result, index) => {
			const folder = located[index]?.[1];
			if (result.status === "fulfilled" && folder !== undefined) {
				return [{ state: result.value.state, folder }];
			}
			// One damaged log must not hide the other workbooks. Opening it reports the error.
			if (result.status === "rejected") console.error(result.reason);
			return [];
		});
		return { folders: tree.folders, workbooks };
	}

	/** Writes revision 1 of a new workbook in `folder`. Throws `conflict` when the id is taken. */
	async create(
		id: WorkbookId,
		folder: FolderPath,
		build: (ts: string) => ChangeDraft,
	): Promise<Workbook> {
		const ts = new Date().toISOString();
		const change = changeOf(1, ts, build(ts));
		const state = replay(id, [change]);
		const entry: Entry = {
			state,
			changes: [change],
			synced: undefined,
			tail: Promise.resolve(),
			listeners: new Set(),
		};
		await this.#lock.exclusive(async () => {
			const seen = (await this.#readTree()).workbooks.get(id);
			if (seen !== undefined) {
				throw new DomainError("conflict", `A workbook with the id "${id}" exists already.`);
			}
			const dir = await createWorkbookDir(this.#dataDir, folder, id);
			await appendChange(logFile(dir), change);
			this.#folders.set(id, folder);
			this.#entries.set(id, Promise.resolve(entry));
			await this.#sync(dir, entry);
		});
		this.#libraryChanged();
		return state;
	}

	/**
	 * Runs `build` in the workbook's write queue and writes the change that it returns. Returns
	 * `null` without writing when `build` returns `null` or a draft without operations.
	 */
	async write(
		id: WorkbookId,
		build: (history: History) => ChangeDraft | null,
	): Promise<Change | null> {
		const entry = await this.#load(id);
		const run = entry.tail.then(() =>
			this.#lock.shared(async () => {
				const dir = await this.#dir(id);
				const draft = build(entry);
				if (draft === null || draft.ops.length === 0) return null;
				const change = changeOf(entry.state.rev + 1, new Date().toISOString(), draft);
				const state = applyChange(entry.state, change);
				await appendChange(logFile(dir), change);
				const retitled = state.title !== entry.state.title;
				entry.state = state;
				entry.changes.push(change);
				await this.#sync(dir, entry);
				for (const listener of entry.listeners) listener(change);
				if (retitled) this.#libraryChanged();
				return change;
			}),
		);
		entry.tail = run.catch(() => undefined);
		return run;
	}

	/**
	 * Calls `listener` with every change after `since`, then with each new change. Without
	 * `since` it starts at the current revision. Returns the function that stops it.
	 */
	async subscribe(
		id: WorkbookId,
		since: number | undefined,
		listener: ChangeListener,
	): Promise<() => void> {
		const entry = await this.#load(id);
		for (const change of entry.changes.slice(since ?? entry.changes.length)) listener(change);
		entry.listeners.add(listener);
		return () => entry.listeners.delete(listener);
	}

	/** Calls `listener` whenever the tree of folders and workbooks changes. Returns the function that stops it. */
	onLibrary(listener: LibraryListener): () => void {
		this.#libraryListeners.add(listener);
		return () => this.#libraryListeners.delete(listener);
	}

	/** Moves the workbook folder to the trash after the writes in its queue, with its record. */
	async delete(id: WorkbookId, by: Deletion): Promise<void> {
		const entry = await this.#load(id);
		const run = entry.tail.then(() =>
			this.#lock.exclusive(async () => {
				const folder = await this.#locate(id);
				const deletedAt = new Date().toISOString();
				const { title } = entry.state;
				await moveToTrash(this.#dataDir, [{ id, title, folder, deletedAt, ...by }]);
				this.#entries.delete(id);
			}),
		);
		entry.tail = run.catch(() => undefined);
		await run;
		this.#libraryChanged();
	}

	listTrash(): Promise<TrashEntry[]> {
		return this.#lock.shared(() => readTrash(this.#dataDir));
	}

	/** Moves a workbook out of the trash into `folder`, or into the folder it was in. Returns the folder. */
	async restoreFromTrash(id: WorkbookId, folder: FolderPath | undefined): Promise<FolderPath> {
		const to = await this.#lock.exclusive(async () => {
			const restored = await restoreFromTrash(this.#dataDir, id, folder);
			this.#folders.set(id, restored);
			return restored;
		});
		this.#libraryChanged();
		return to;
	}

	async purge(id: WorkbookId): Promise<void> {
		await this.#lock.exclusive(() => purgeFromTrash(this.#dataDir, id));
		this.#libraryChanged();
	}

	/** Moves a workbook into `folder`. Its next write resolves the new folder. */
	async moveWorkbook(id: WorkbookId, folder: FolderPath): Promise<void> {
		await this.#lock.exclusive(async () => {
			await moveWorkbookDir(this.#dataDir, id, await this.#locate(id), folder);
			this.#folders.set(id, folder);
		});
		this.#libraryChanged();
	}

	/** Creates a folder and its missing parents. Throws `conflict` when it exists. */
	async createFolder(folder: FolderPath): Promise<void> {
		await this.#lock.exclusive(async () => {
			if (!(await makeFolder(this.#dataDir, folder))) {
				throw new DomainError("conflict", `The folder /${folder} exists already.`);
			}
		});
		this.#libraryChanged();
	}

	/** Renames or moves a folder. The workbooks inside resolve their new folder at their next use. */
	async moveFolder(from: FolderPath, to: FolderPath): Promise<void> {
		await this.#lock.exclusive(() => moveFolder(this.#dataDir, from, to));
		this.#libraryChanged();
	}

	/**
	 * Moves every workbook in the folder and in the folders inside it to the trash, then deletes
	 * the folders. Workbooks go first, so a crash loses nothing and a second call finishes the job.
	 * Returns how many workbooks went to the trash.
	 */
	async deleteFolder(folder: FolderPath, by: Deletion): Promise<number> {
		const count = await this.#lock.exclusive(async () => {
			const inside = await folderContents(this.#dataDir, folder);
			const deletedAt = new Date().toISOString();
			// Every log is read before anything moves, so a damaged one stops the delete at the start.
			// The tree lock is held, so the log is complete and a workbook in memory cannot be awaited.
			const records = await Promise.all(
				[...inside].map(async ([id, at]) => {
					const changes = await readLog(logFile(workbookDir(this.#dataDir, at, id)));
					const { title } = replay(id, changes);
					return { id, title, folder: at, deletedAt, ...by };
				}),
			);
			await moveToTrash(this.#dataDir, records);
			for (const { id } of records) this.#entries.delete(id);
			await deleteFolder(this.#dataDir, folder);
			return records.length;
		});
		this.#libraryChanged();
		return count;
	}
}
