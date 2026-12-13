import { applyChange, emptyWorkbook, replay } from "../apply.ts";
import { type Actor, type Workbook, WorkbookIdSchema } from "../model.ts";
import type { Change, OpInput } from "../ops.ts";
import { prepare, prepareCreate } from "../prepare.ts";

// Test support: an in-memory change log, and one scripted history that uses every operation kind.

export const TEST_ID = WorkbookIdSchema.parse("test");
export const USER: Actor = { kind: "user", name: "owner" };
export const AGENT: Actor = { kind: "agent", name: "test-agent" };

export type Log = { readonly state: Workbook; readonly changes: readonly Change[] };

function stamp(rev: number): string {
	return new Date(Date.UTC(2026, 0, 1, 0, rev)).toISOString();
}

export function startLog(title: string, inputs: readonly OpInput[] = []): Log {
	const ts = stamp(1);
	const draft = prepareCreate(emptyWorkbook(TEST_ID, title, ts), inputs);
	const change: Change = { rev: 1, ts, actor: USER, reason: null, ...draft };
	return { state: replay(TEST_ID, [change]), changes: [change] };
}

/** Appends one change. Returns the same log when the inputs change nothing. */
export function write(
	log: Log,
	inputs: readonly OpInput[],
	actor: Actor = USER,
	reason: string | null = null,
): Log {
	const draft = prepare(log.state, inputs);
	if (draft.ops.length === 0) return log;
	const rev = log.state.rev + 1;
	const change: Change = { rev, ts: stamp(rev), actor, reason, ...draft };
	return { state: applyChange(log.state, change), changes: [...log.changes, change] };
}

const BODY = {
	root: "page",
	elements: {
		page: { type: "Stack", props: {}, children: ["title", "note"] },
		title: { type: "Heading", props: { text: "Overview", level: 2 } },
		note: { type: "Markdown", props: { text: "Largest supplier in **Korea**." } },
	},
};

/** A history that uses every operation kind at least once. */
export function buildScenario(): Log {
	let log = startLog("Battery makers", [
		{
			op: "sheet.add",
			name: "Companies",
			columns: [
				{ name: "Name", type: "text" },
				{ name: "Price", type: "number" },
				{ name: "Listed", type: "checkbox" },
				{ name: "Founded", type: "date" },
				{ name: "Status", type: "select", options: ["Todo", "Done"] },
				{ name: "Tags", type: "multi_select" },
				{ name: "Site", type: "url" },
			],
		},
	]);
	const step = (
		inputs: readonly OpInput[],
		actor: Actor = AGENT,
		reason: string | null = "Test",
	) => {
		log = write(log, inputs, actor, actor.kind === "agent" ? reason : null);
	};

	step([
		{
			op: "row.add",
			sheetId: "s1",
			cells: {
				c1: "삼성SDI",
				c2: 100,
				c3: true,
				c4: "1970-01-20",
				c5: "Todo",
				c6: ["battery", "ev"],
				c7: "https://example.com/sdi",
			},
			body: BODY,
		},
		{
			op: "row.add",
			sheetId: "s1",
			cells: { c1: 'LG "Energy", Solution', c2: "250.5", c5: "Doing" },
		},
		{ op: "row.add", sheetId: "s1", cells: { c1: "line one\nline two", c6: "ev, storage" } },
	]);
	step([{ op: "row.update", sheetId: "s1", rowId: "r1", cells: { c2: 120, c5: "Done" } }], USER);
	step([{ op: "body.set", sheetId: "s1", rowId: "r2", body: BODY }]);
	step([
		{ op: "workbook.update", title: "Battery makers 2026", info: "# Goal\n\nCompare suppliers." },
	]);
	step([
		{ op: "sheet.add", name: "Notes", columns: [{ name: "Note", type: "text" }], after: null },
	]);
	step([{ op: "sheet.update", sheetId: "s2", name: "Memo" }], USER);
	step([{ op: "row.add", sheetId: "s2", cells: { c8: "=SUM(1,2)" } }]);
	step([{ op: "column.add", sheetId: "s1", name: "Rank", type: "number", after: "c1" }]);
	step([{ op: "column.update", sheetId: "s1", columnId: "c9", name: "Ranking" }], USER);
	// A type change converts each cell through its text form: 120 becomes "120".
	step([{ op: "column.update", sheetId: "s1", columnId: "c2", type: "text" }]);
	// Renames one option and removes another. The cell that held the removed option is cleared.
	step([
		{
			op: "column.update",
			sheetId: "s1",
			columnId: "c5",
			options: [
				{ id: "o1", name: "Backlog" },
				{ id: "o2", name: "Done" },
			],
		},
	]);
	step([{ op: "column.update", sheetId: "s1", columnId: "c6", type: "select" }]);
	step([{ op: "column.delete", sheetId: "s1", columnId: "c7" }], USER);
	step([{ op: "row.delete", sheetId: "s1", rowId: "r2" }]);
	step([{ op: "body.set", sheetId: "s1", rowId: "r1", body: null }], USER);
	step([{ op: "change.annotate", rev: 3, reason: "Updated after the Q3 call" }], USER);
	step([{ op: "sheet.delete", sheetId: "s2" }]);
	// Steps from here on were added with the move operations. The frozen log has them appended.
	step([{ op: "sheet.add", name: "Archive", columns: [{ name: "Item", type: "text" }] }]);
	step([{ op: "sheet.move", sheetId: "s3", after: null }], USER);
	step([{ op: "column.move", sheetId: "s1", columnId: "c9", after: "c5" }]);
	step([{ op: "column.move", sheetId: "s1", columnId: "c1", after: "c2" }], USER);
	// Steps from here on were added with row moves.
	step([
		{ op: "row.add", sheetId: "s1", cells: { c1: "CATL" } },
		{ op: "row.add", sheetId: "s1", cells: { c1: "BYD" } },
	]);
	step([{ op: "row.move", sheetId: "s1", rowId: "r6", after: null }], USER);
	step([{ op: "row.move", sheetId: "s1", rowId: "r1", after: "r5" }]);
	return log;
}
