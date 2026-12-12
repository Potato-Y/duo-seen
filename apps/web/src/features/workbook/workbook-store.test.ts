import { type Actor, type Change, replay, type Workbook } from "@duo-seen/core";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { buildScenario, TEST_ID } from "../../../../../packages/core/src/fixtures/scenario.ts";
import type { ChangeStreamHandlers } from "../../shared/api.ts";
import { flashKey, type StoreTransport, WorkbookStore } from "./workbook-store.ts";

const { changes } = buildScenario();
const SELF: Actor = { kind: "user", name: "owner" };

function at(rev: number): Workbook {
	return replay(TEST_ID, changes, rev);
}

function change(rev: number): Change {
	const found = changes[rev - 1];
	if (found === undefined) throw new Error(`The scenario has no revision ${rev}.`);
	return found;
}

/** A transport whose server is at a revision that the test sets. */
function fakeTransport(serverRev: { value: number }) {
	const streams: { since: number; handlers: ChangeStreamHandlers; closed: boolean }[] = [];
	const transport: StoreTransport = {
		loadWorkbook: vi.fn(async () => at(serverRev.value)),
		loadSession: async () => ({ actor: SELF }),
		openEvents: (_id, since, handlers) => {
			const stream = { since, handlers, closed: false };
			streams.push(stream);
			return () => {
				stream.closed = true;
			};
		},
	};
	const stream = () => {
		const last = streams.at(-1);
		if (last === undefined || last.closed) throw new Error("No open stream.");
		return last.handlers;
	};
	return { transport, streams, stream };
}

function ready(store: WorkbookStore) {
	const state = store.getState();
	if (state.status !== "ready") throw new Error(`The store is ${state.status}.`);
	return state;
}

beforeEach(() => {
	vi.useFakeTimers();
});

afterEach(() => {
	vi.useRealTimers();
});

test("loads the workbook and opens the stream from its revision", async () => {
	const { transport, streams } = fakeTransport({ value: 5 });
	const store = new WorkbookStore(TEST_ID, transport);
	store.start();
	await vi.runAllTimersAsync();
	expect(ready(store).workbook.rev).toBe(5);
	expect(streams.map((stream) => stream.since)).toEqual([5]);
});

test("applies changes in order and gives the same state as the server", async () => {
	const { transport, stream } = fakeTransport({ value: 3 });
	const store = new WorkbookStore(TEST_ID, transport);
	store.start();
	await vi.runAllTimersAsync();
	for (const rev of [4, 5, 6, 7]) stream().onChange(change(rev));
	const state = ready(store);
	expect(state.workbook).toEqual(at(7));
	expect(state.live.map((applied) => applied.rev)).toEqual([4, 5, 6, 7]);
});

test("ignores a change that it already has", async () => {
	const { transport, stream } = fakeTransport({ value: 3 });
	const store = new WorkbookStore(TEST_ID, transport);
	store.start();
	await vi.runAllTimersAsync();
	stream().onChange(change(4));
	const before = store.getState();
	stream().onChange(change(4));
	stream().onChange(change(2));
	expect(store.getState()).toBe(before);
	expect(ready(store).workbook).toEqual(at(4));
});

test("reloads the workbook when a revision is missing, then follows from the new revision", async () => {
	const server = { value: 3 };
	const { transport, streams, stream } = fakeTransport(server);
	const store = new WorkbookStore(TEST_ID, transport);
	store.start();
	await vi.runAllTimersAsync();
	server.value = 6;
	stream().onChange(change(6));
	await vi.runAllTimersAsync();
	expect(transport.loadWorkbook).toHaveBeenCalledTimes(2);
	expect(ready(store).workbook).toEqual(at(6));
	expect(streams.map((opened) => [opened.since, opened.closed])).toEqual([
		[3, true],
		[6, false],
	]);
	stream().onChange(change(7));
	expect(ready(store).workbook).toEqual(at(7));
});

test("reconnects after a stream error from the last applied revision", async () => {
	const { transport, streams, stream } = fakeTransport({ value: 3 });
	const store = new WorkbookStore(TEST_ID, transport);
	store.start();
	await vi.runAllTimersAsync();
	stream().onChange(change(4));
	stream().onError();
	expect(ready(store).connection).toBe("offline");
	await vi.runAllTimersAsync();
	expect(streams.map((opened) => opened.since)).toEqual([3, 4]);
	expect(transport.loadWorkbook).toHaveBeenCalledTimes(1);
});

test("flashes the cells that someone else wrote, and not the cells that this page wrote", async () => {
	const { transport, stream } = fakeTransport({ value: 1 });
	const store = new WorkbookStore(TEST_ID, transport);
	store.start();
	await vi.runAllTimersAsync();
	// Revision 2 is three rows that an agent added. Revision 3 is a cell edit by SELF.
	stream().onChange(change(2));
	expect(ready(store).flashes.has(flashKey("s1", "r1", "c1"))).toBe(true);
	expect(ready(store).flashes.has(flashKey("s1", "r3", "c6"))).toBe(true);
	await vi.advanceTimersByTimeAsync(5000);
	expect(ready(store).flashes.size).toBe(0);
	stream().onChange(change(3));
	expect(ready(store).workbook.rev).toBe(3);
	expect(ready(store).flashes.size).toBe(0);
});
