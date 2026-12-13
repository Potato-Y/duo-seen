import { expect, test } from "vitest";
import fixtureLog from "./fixtures/log-v1.jsonl?raw";
import { buildScenario, startLog, TEST_ID, write } from "./fixtures/scenario.ts";
import { applyChange, ChangeSchema, type Op, ReplayError, replay, type Workbook } from "./index.ts";

function deepFreeze<T>(value: T): T {
	if (typeof value === "object" && value !== null && !Object.isFrozen(value)) {
		Object.freeze(value);
		for (const child of Object.values(value)) deepFreeze(child);
	}
	return value;
}

function parseLog(text: string) {
	return text
		.split("\n")
		.filter((line) => line !== "")
		.map((line) => ChangeSchema.parse(JSON.parse(line)));
}

test("the frozen v1 log replays to the committed state", async () => {
	const state = replay(TEST_ID, parseLog(fixtureLog));
	await expect(`${JSON.stringify(state, null, "\t")}\n`).toMatchFileSnapshot(
		"./fixtures/log-v1.expected.json",
	);
});

test("the frozen v1 log uses every operation kind", () => {
	const used = new Set(parseLog(fixtureLog).flatMap((change) => change.ops.map((op) => op.op)));
	const all: Record<Op["op"], true> = {
		"workbook.create": true,
		"workbook.update": true,
		"sheet.add": true,
		"sheet.update": true,
		"sheet.delete": true,
		"sheet.move": true,
		"column.add": true,
		"column.update": true,
		"column.delete": true,
		"column.move": true,
		"row.add": true,
		"row.update": true,
		"row.delete": true,
		"row.move": true,
		"body.set": true,
		"change.annotate": true,
	};
	expect([...used].sort()).toEqual(Object.keys(all).sort());
});

test("replay up to a revision gives the state at that revision", () => {
	const { changes } = buildScenario();
	expect(replay(TEST_ID, changes, 1).sheets.map((sheet) => sheet.name)).toEqual(["Companies"]);
	expect(replay(TEST_ID, changes, 2).sheets[0]?.rows).toHaveLength(3);
	expect(replay(TEST_ID, changes, 5).title).toBe("Battery makers 2026");
});

test("applyChange does not modify its input", () => {
	const { changes } = buildScenario();
	let state: Workbook = deepFreeze(replay(TEST_ID, changes, 1));
	for (const change of changes.slice(1)) {
		state = deepFreeze(applyChange(state, deepFreeze(change)));
	}
	expect(state.rev).toBe(changes.length);
});

test("a change leaves the sheets that it does not touch identical by reference", () => {
	let log = startLog("Two sheets", [
		{ op: "sheet.add", name: "A", columns: [{ name: "Name", type: "text" }] },
		{ op: "sheet.add", name: "B", columns: [{ name: "Name", type: "text" }] },
	]);
	const before = log.state;
	log = write(log, [{ op: "row.add", sheetId: "s1", cells: { c1: "x" } }]);
	expect(log.state.sheets[1]).toBe(before.sheets[1]);
	expect(log.state.sheets[0]).not.toBe(before.sheets[0]);
});

test("a change with the wrong revision is rejected", () => {
	const { state, changes } = buildScenario();
	const last = changes.at(-1);
	if (last === undefined) throw new Error("empty scenario");
	expect(() => applyChange(state, last)).toThrow(ReplayError);
});

test("an operation on an unknown row is rejected instead of ignored", () => {
	const { state } = startLog("Empty", [{ op: "sheet.add", name: "A" }]);
	const change = ChangeSchema.parse({
		rev: 2,
		ts: "2026-01-01T00:02:00.000Z",
		actor: { kind: "user", name: "owner" },
		reason: null,
		ops: [{ op: "row.delete", sheetId: "s1", rowId: "r9" }],
		names: {},
	});
	expect(() => applyChange(state, change)).toThrow(ReplayError);
});

test("a log line with a field that this version does not know is rejected", () => {
	const line = {
		rev: 2,
		ts: "2026-01-01T00:02:00.000Z",
		actor: { kind: "user", name: "owner" },
		reason: null,
		ops: [{ op: "sheet.delete", sheetId: "s1", cascade: true }],
		names: {},
	};
	expect(ChangeSchema.safeParse(line).success).toBe(false);
});
