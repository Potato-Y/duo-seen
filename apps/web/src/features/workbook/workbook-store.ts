import {
	type Actor,
	applyChange,
	type Change,
	findSheet,
	type Workbook,
	type WorkbookId,
} from "@duo-seen/core";
import type { ChangeStreamHandlers } from "../../shared/api.ts";

// One store per open workbook (ADR 0007). It loads the workbook, follows the event stream from
// that revision, and applies each change with the same `applyChange` that the server runs.

export type StoreTransport = {
	loadWorkbook(id: WorkbookId): Promise<Workbook>;
	loadSession(): Promise<{ actor: Actor }>;
	openEvents(id: WorkbookId, since: number, handlers: ChangeStreamHandlers): () => void;
};

export type Connection = "connecting" | "live" | "offline";

export type ReadyState = {
	readonly status: "ready";
	readonly workbook: Workbook;
	/** The revision of the loaded workbook. Changes after it are in `live`. */
	readonly baseRev: number;
	/** The changes applied from the stream since the load, oldest first. */
	readonly live: readonly Change[];
	readonly connection: Connection;
	/** Cells that a change by someone else just touched, as `flashKey` values. */
	readonly flashes: ReadonlySet<string>;
	/** Who this page writes as. `null` until the session is known. */
	readonly self: Actor | null;
};

export type StoreState =
	| { readonly status: "loading" }
	| { readonly status: "failed"; readonly message: string }
	| ReadyState;

export const FLASH_MS = 1600;
export const RETRY_MS = 2000;

export function flashKey(sheetId: string, rowId: string, columnId: string): string {
	return `${sheetId}/${rowId}/${columnId}`;
}

function sameActor(a: Actor | null, b: Actor): boolean {
	return a !== null && a.kind === b.kind && a.name === b.name;
}

/** The cells that a change wrote, in the state after the change. */
function touchedCells(change: Change, after: Workbook): string[] {
	return change.ops.flatMap((op) => {
		if (op.op === "row.update") {
			return Object.keys(op.set).map((columnId) => flashKey(op.sheetId, op.rowId, columnId));
		}
		if (op.op === "row.add") {
			const columns = findSheet(after, op.sheetId)?.columns ?? [];
			return columns.map((column) => flashKey(op.sheetId, op.row.id, column.id));
		}
		return [];
	});
}

export class WorkbookStore {
	readonly id: WorkbookId;
	readonly #transport: StoreTransport;
	#state: StoreState = { status: "loading" };
	readonly #listeners = new Set<() => void>();
	#closeEvents: (() => void) | null = null;
	readonly #timers = new Set<ReturnType<typeof setTimeout>>();
	/** Increases on every load and on stop, so a late answer from an older load is dropped. */
	#generation = 0;

	constructor(id: WorkbookId, transport: StoreTransport) {
		this.id = id;
		this.#transport = transport;
	}

	subscribe = (listener: () => void): (() => void) => {
		this.#listeners.add(listener);
		return () => this.#listeners.delete(listener);
	};

	getState = (): StoreState => this.#state;

	/** Loads the workbook and follows its changes. Returns a function that stops the store. */
	start(): () => void {
		void this.#load();
		return () => this.#stop();
	}

	#set(state: StoreState): void {
		this.#state = state;
		for (const listener of this.#listeners) listener();
	}

	#later(ms: number, run: () => void): void {
		const timer = setTimeout(() => {
			this.#timers.delete(timer);
			run();
		}, ms);
		this.#timers.add(timer);
	}

	#stop(): void {
		this.#generation++;
		this.#closeEvents?.();
		this.#closeEvents = null;
		for (const timer of this.#timers) clearTimeout(timer);
		this.#timers.clear();
	}

	async #load(): Promise<void> {
		const generation = ++this.#generation;
		this.#closeEvents?.();
		this.#closeEvents = null;
		const previous = this.#state;
		const knownSelf = previous.status === "ready" ? previous.self : null;
		let workbook: Workbook;
		let self: Actor | null;
		try {
			[workbook, self] = await Promise.all([
				this.#transport.loadWorkbook(this.id),
				knownSelf ??
					this.#transport.loadSession().then(
						(session) => session.actor,
						() => null,
					),
			]);
		} catch (error) {
			if (generation !== this.#generation) return;
			if (previous.status === "ready") {
				this.#set({ ...previous, connection: "offline" });
				this.#later(RETRY_MS, () => void this.#load());
			} else {
				this.#set({
					status: "failed",
					message: error instanceof Error ? error.message : String(error),
				});
			}
			return;
		}
		if (generation !== this.#generation) return;
		this.#set({
			status: "ready",
			workbook,
			baseRev: workbook.rev,
			live: [],
			connection: "connecting",
			flashes: new Set(),
			self,
		});
		this.#open(generation);
	}

	#open(generation: number): void {
		const state = this.#state;
		if (state.status !== "ready") return;
		const current = () => generation === this.#generation;
		this.#closeEvents = this.#transport.openEvents(this.id, state.workbook.rev, {
			onOpen: () => {
				const ready = this.#state;
				if (current() && ready.status === "ready") this.#set({ ...ready, connection: "live" });
			},
			onChange: (change) => {
				if (current()) this.#receive(change, generation);
			},
			onError: () => {
				const ready = this.#state;
				if (!current() || ready.status !== "ready") return;
				this.#closeEvents?.();
				this.#closeEvents = null;
				this.#set({ ...ready, connection: "offline" });
				// Reconnect from the last applied revision, not from the one the stream started at.
				this.#later(RETRY_MS, () => {
					if (current()) this.#open(generation);
				});
			},
		});
	}

	#receive(change: Change, generation: number): void {
		const state = this.#state;
		if (state.status !== "ready") return;
		const rev = state.workbook.rev;
		if (change.rev <= rev) return;
		if (change.rev > rev + 1) {
			void this.#load();
			return;
		}
		let workbook: Workbook;
		try {
			workbook = applyChange(state.workbook, change);
		} catch {
			// The change does not fit our copy, so our copy is wrong. Start over from the server.
			void this.#load();
			return;
		}
		const touched = sameActor(state.self, change.actor) ? [] : touchedCells(change, workbook);
		const flashes = touched.length === 0 ? state.flashes : new Set([...state.flashes, ...touched]);
		// A change proves the stream is open, even when its headers came late.
		this.#set({
			...state,
			workbook,
			live: [...state.live, change],
			flashes,
			connection: "live",
		});
		if (touched.length > 0) this.#later(FLASH_MS, () => this.#unflash(touched, generation));
	}

	#unflash(keys: readonly string[], generation: number): void {
		const state = this.#state;
		if (generation !== this.#generation || state.status !== "ready") return;
		const flashes = new Set(state.flashes);
		for (const key of keys) flashes.delete(key);
		this.#set({ ...state, flashes });
	}
}
