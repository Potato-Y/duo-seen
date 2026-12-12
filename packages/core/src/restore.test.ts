import { expect, test } from "vitest";
import { applyOp } from "./apply.ts";
import { buildScenario, startLog, TEST_ID, write } from "./fixtures/scenario.ts";
import { prepareRestore, replay, type Workbook } from "./index.ts";

function content(state: Workbook) {
	return { title: state.title, info: state.info, sheets: state.sheets };
}

test("restoring any revision from any other revision gives the content of that revision", () => {
	const { changes } = buildScenario();
	const states = changes.map((_, index) => replay(TEST_ID, changes, index + 1));
	for (const from of states) {
		for (const target of states) {
			const restored = prepareRestore(from, target).ops.reduce(applyOp, from);
			expect(content(restored), `from ${from.rev} to ${target.rev}`).toEqual(content(target));
		}
	}
});

test("restoring the current revision needs no operation", () => {
	const { state } = buildScenario();
	expect(prepareRestore(state, state).ops).toEqual([]);
});

test("a restored row keeps its id, its cells, and its body", () => {
	let log = startLog("Restore", [
		{ op: "sheet.add", name: "A", columns: [{ name: "Name", type: "text" }] },
	]);
	const body = { root: "t", elements: { t: { type: "Text", props: { text: "kept" } } } };
	log = write(log, [{ op: "row.add", sheetId: "s1", cells: { c1: "first" }, body }]);
	const withRow = log.state;
	log = write(log, [{ op: "row.delete", sheetId: "s1", rowId: "r1" }]);
	log = write(log, [{ op: "row.add", sheetId: "s1", cells: { c1: "second" } }]);

	const restored = prepareRestore(log.state, withRow).ops.reduce(applyOp, log.state);
	expect(restored.sheets[0]?.rows).toEqual([{ id: "r1", cells: { c1: "first" } }]);
	expect(restored.sheets[0]?.bodies).toEqual({ r1: body });
	// Ids are never reused, so the counter does not go back.
	expect(restored.next.row).toBe(3);
});

test("a restore records the names of the items that it brings back", () => {
	const { state, changes } = buildScenario();
	const draft = prepareRestore(state, replay(TEST_ID, changes, 6));
	expect(draft.names.s2).toBe("Notes");
});
