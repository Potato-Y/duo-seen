import {
	applyChange,
	type Change,
	DomainError,
	type Draft,
	notFound,
	replay,
	type Workbook,
	type WorkbookId,
} from "@duo-seen/core";
import {
	createWorkbookDir,
	hasWorkbook,
	listWorkbookIds,
	logFile,
	moveToTrash,
	workbookDir,
} from "../storage/data-dir.ts";
import { appendChange, readLog } from "../storage/log.ts";
import { syncSnapshot } from "../storage/snapshot.ts";

export type ChangeListener = (change: Change) => void;

/** What a write sees: the current state and every change so far. */
export type History = { readonly state: Workbook; readonly changes: readonly Change[] };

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

/** Workbook state in memory, one write queue per workbook, and the subscribers to its changes. */
export class WorkbookStore {
	readonly #dataDir: string;
	readonly #entries = new Map<WorkbookId, Promise<Entry>>();

	constructor(dataDir: string) {
		this.#dataDir = dataDir;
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

	async #read(id: WorkbookId): Promise<Entry> {
		if (!hasWorkbook(this.#dataDir, id)) throw notFound(`Unknown workbook "${id}".`);
		const changes = await readLog(logFile(this.#dataDir, id));
		const state = replay(id, changes);
		const entry: Entry = {
			state,
			changes,
			synced: undefined,
			tail: Promise.resolve(),
			listeners: new Set(),
		};
		await this.#sync(id, entry);
		return entry;
	}

	async #sync(id: WorkbookId, entry: Entry): Promise<void> {
		const state = entry.state;
		try {
			await syncSnapshot(workbookDir(this.#dataDir, id), state, entry.synced);
			entry.synced = state;
		} catch (error) {
			// The change is in the log already. The next sync rewrites what this one missed.
			console.error(`Could not write the generated files of ${id}:`, error);
		}
	}

	async get(id: WorkbookId): Promise<History> {
		return this.#load(id);
	}

	// shortcut: listing loads every workbook into memory, fine for hundreds of workbooks; keep a summary file when lists get slow.
	async list(): Promise<Workbook[]> {
		const ids = await listWorkbookIds(this.#dataDir);
		const results = await Promise.allSettled(ids.map((id) => this.#load(id)));
		return results.flatMap((result) => {
			if (result.status === "fulfilled") return [result.value.state];
			// One damaged log must not hide the other workbooks. Opening it reports the error.
			console.error(result.reason);
			return [];
		});
	}

	/** Writes revision 1 of a new workbook. Throws `conflict` when the folder exists. */
	async create(id: WorkbookId, build: (ts: string) => ChangeDraft): Promise<Workbook> {
		const ts = new Date().toISOString();
		const change = changeOf(1, ts, build(ts));
		const state = replay(id, [change]);
		if (!(await createWorkbookDir(this.#dataDir, id))) {
			throw new DomainError("conflict", `A workbook with the id "${id}" exists already.`);
		}
		await appendChange(logFile(this.#dataDir, id), change);
		const entry: Entry = {
			state,
			changes: [change],
			synced: undefined,
			tail: Promise.resolve(),
			listeners: new Set(),
		};
		this.#entries.set(id, Promise.resolve(entry));
		await this.#sync(id, entry);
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
		const run = entry.tail.then(async () => {
			if (!hasWorkbook(this.#dataDir, id)) throw notFound(`Unknown workbook "${id}".`);
			const draft = build(entry);
			if (draft === null || draft.ops.length === 0) return null;
			const change = changeOf(entry.state.rev + 1, new Date().toISOString(), draft);
			const state = applyChange(entry.state, change);
			await appendChange(logFile(this.#dataDir, id), change);
			entry.state = state;
			entry.changes.push(change);
			await this.#sync(id, entry);
			for (const listener of entry.listeners) listener(change);
			return change;
		});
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

	/** Moves the workbook folder to the trash after the writes in its queue. */
	async delete(id: WorkbookId): Promise<void> {
		const entry = await this.#load(id);
		const run = entry.tail.then(async () => {
			await moveToTrash(this.#dataDir, id, new Date().toISOString());
			this.#entries.delete(id);
		});
		entry.tail = run.catch(() => undefined);
		await run;
	}
}
