import { applyOp } from "./apply.ts";
import { validateBody } from "./body.ts";
import { formatCell, type ParsedCell, parseCell } from "./column-types.ts";
import { diff } from "./diff.ts";
import { DomainError, invalid, notFound } from "./errors.ts";
import {
	type Cells,
	type CellValue,
	type Column,
	type ColumnId,
	type ColumnType,
	deepEqual,
	findColumn,
	findRow,
	findSheet,
	hasOptions,
	type OptionId,
	type Row,
	type RowId,
	type SelectOption,
	type Sheet,
	type SheetId,
	type Workbook,
} from "./model.ts";
import { collectNames } from "./names.ts";
import type { CellInput, Draft, NewColumn, Op, OpInput } from "./ops.ts";

// Everything that needs judgment happens here, before a change is logged: validation, parsing,
// id allocation, and cell conversion. The operations that come out are explicit (ADR 0004).

/** The operations so far and the state that they produce. Local to one `prepare` call. */
type Work = { state: Workbook; readonly ops: Op[] };

function push(work: Work, op: Op): void {
	work.ops.push(op);
	work.state = applyOp(work.state, op);
}

function listed(items: readonly { id: string; name: string }[]): string {
	return items.map((item) => `${item.name} (${item.id})`).join(", ") || "none";
}

function sheetOf(state: Workbook, sheetId: SheetId): Sheet {
	const sheet = findSheet(state, sheetId);
	if (sheet === undefined) {
		throw notFound(`Unknown sheet "${sheetId}". Sheets: ${listed(state.sheets)}.`);
	}
	return sheet;
}

function columnOf(sheet: Sheet, columnId: ColumnId): Column {
	const column = findColumn(sheet, columnId);
	if (column === undefined) {
		throw notFound(
			`Unknown column "${columnId}" in sheet "${sheet.name}". Columns: ${listed(sheet.columns)}.`,
		);
	}
	return column;
}

function rowOf(sheet: Sheet, rowId: RowId): Row {
	const row = findRow(sheet, rowId);
	if (row === undefined) throw notFound(`Unknown row "${rowId}" in sheet "${sheet.name}".`);
	return row;
}

function sameName(a: string, b: string): boolean {
	return a.toLowerCase() === b.toLowerCase();
}

function assertFreeName(
	kind: "sheet" | "column",
	name: string,
	taken: readonly { id: string; name: string }[],
	selfId?: string,
): void {
	if (kind === "column" && name.startsWith("_")) {
		throw invalid(`A column name cannot start with "_": "${name}".`);
	}
	if (taken.some((item) => item.id !== selfId && sameName(item.name, name))) {
		throw new DomainError("conflict", `A ${kind} named "${name}" already exists.`);
	}
}

/** The id of the item before the one with `id`, or `null` when it is the first. */
function predecessor<Id extends string>(items: readonly { id: Id }[], id: Id): Id | null {
	const index = items.findIndex((item) => item.id === id);
	return items[index - 1]?.id ?? null;
}

function lastId<Id extends string>(items: readonly { id: Id }[]): Id | null {
	return items.at(-1)?.id ?? null;
}

function cleanOptionNames(names: readonly string[]): string[] {
	const unique: string[] = [];
	for (const name of names) {
		if (name.includes(",")) throw invalid(`An option name cannot contain a comma: "${name}".`);
		if (!unique.some((existing) => sameName(existing, name))) unique.push(name);
	}
	return unique;
}

/** Returns `options` plus one new option per name that it lacks. Ids start at `nextNumber`. */
function withOptions(
	options: readonly SelectOption[],
	names: readonly string[],
	nextNumber: number,
): SelectOption[] {
	const all = [...options];
	let number = nextNumber;
	for (const name of names) {
		if (all.some((option) => sameName(option.name, name))) continue;
		all.push({ id: `o${number}`, name });
		number += 1;
	}
	return all;
}

function optionIds(options: readonly SelectOption[], names: readonly string[]): OptionId[] {
	return names.flatMap((name) => options.find((option) => sameName(option.name, name))?.id ?? []);
}

function parseFor(column: Pick<Column, "name">, type: ColumnType, input: CellInput): ParsedCell {
	try {
		return parseCell(type, input);
	} catch (error) {
		if (error instanceof DomainError) {
			throw new DomainError(error.code, `Column "${column.name}": ${error.message}`);
		}
		throw error;
	}
}

/** Turns a cell input into the value to store. Adds missing select options to the column first. */
function resolveCell(
	work: Work,
	sheetId: SheetId,
	columnId: ColumnId,
	input: CellInput,
): CellValue | null {
	const column = columnOf(sheetOf(work.state, sheetId), columnId);
	const parsed = parseFor(column, column.type, input);
	if (parsed.kind === "empty") return null;
	if (parsed.kind === "value") return parsed.value;

	const before = column.options ?? [];
	const options = withOptions(before, parsed.names, work.state.next.option);
	if (options.length > before.length) {
		push(work, {
			op: "column.update",
			sheetId,
			columnId,
			set: { options },
			prev: { options: before },
		});
	}
	const ids = optionIds(options, parsed.names);
	return column.type === "select" ? (ids[0] ?? null) : ids;
}

function resolveCells(
	work: Work,
	sheetId: SheetId,
	inputs: Readonly<Record<string, CellInput>>,
): Map<ColumnId, CellValue | null> {
	const sheet = sheetOf(work.state, sheetId);
	const unknown = Object.keys(inputs).find((key) => !sheet.columns.some((c) => c.id === key));
	if (unknown !== undefined) {
		throw notFound(
			`Unknown column "${unknown}" in sheet "${sheet.name}". Columns: ${listed(sheet.columns)}.`,
		);
	}
	const values = new Map<ColumnId, CellValue | null>();
	for (const column of sheet.columns) {
		const input = inputs[column.id];
		if (input !== undefined) values.set(column.id, resolveCell(work, sheetId, column.id, input));
	}
	return values;
}

function addColumn(
	work: Work,
	sheetId: SheetId,
	spec: NewColumn,
	after: ColumnId | null | undefined,
): void {
	const sheet = sheetOf(work.state, sheetId);
	assertFreeName("column", spec.name, sheet.columns);
	if (spec.options !== undefined && !hasOptions(spec.type)) {
		throw invalid(`A ${spec.type} column has no options. Only select and multi_select have them.`);
	}
	const position = after === undefined ? lastId(sheet.columns) : after;
	if (position !== null) columnOf(sheet, position);
	const base = { id: `c${work.state.next.column}`, name: spec.name, type: spec.type } as const;
	const column: Column = hasOptions(spec.type)
		? {
				...base,
				options: withOptions([], cleanOptionNames(spec.options ?? []), work.state.next.option),
			}
		: base;
	push(work, { op: "column.add", sheetId, column, after: position });
}

type OptionEntry = { id?: string | undefined; name: string };

/** Builds the new option list of a column from the full list that a client sent. */
function resolveOptionList(
	column: Column,
	entries: readonly OptionEntry[],
	nextNumber: number,
): SelectOption[] {
	const existing = column.options ?? [];
	cleanOptionNames(entries.map((entry) => entry.name));
	const names = new Set<string>();
	const options: SelectOption[] = [];
	let number = nextNumber;
	for (const entry of entries) {
		const key = entry.name.toLowerCase();
		if (names.has(key)) throw invalid(`The option "${entry.name}" is listed twice.`);
		names.add(key);
		if (entry.id === undefined) {
			options.push({ id: `o${number}`, name: entry.name });
			number += 1;
			continue;
		}
		if (options.some((option) => option.id === entry.id)) {
			throw invalid(`The option id "${entry.id}" is listed twice.`);
		}
		const kept = existing.find((option) => option.id === entry.id);
		if (kept === undefined) {
			throw notFound(
				`Unknown option "${entry.id}" in column "${column.name}". Options: ${listed(existing)}.`,
			);
		}
		options.push({ id: kept.id, name: entry.name });
	}
	return options;
}

/** The value of one cell after its column changes type or loses options. */
function convertCell(
	old: CellValue,
	column: Column,
	type: ColumnType,
	options: readonly SelectOption[],
	firstFreeOption: number,
): { value: CellValue | null; options: readonly SelectOption[] } {
	if (hasOptions(column.type) && hasOptions(type)) {
		// Both are select types, so option ids carry over. Ids of removed options drop out.
		const held = Array.isArray(old) ? old : [old];
		const ids = options.filter((option) => held.includes(option.id)).map((option) => option.id);
		const value = type === "select" ? (ids[0] ?? null) : ids.length > 0 ? ids : null;
		return { value, options };
	}
	let parsed: ParsedCell;
	try {
		parsed = parseCell(type, formatCell(old, column));
	} catch (error) {
		if (!(error instanceof DomainError)) throw error;
		// The new type cannot hold this text, so the cell becomes empty.
		parsed = { kind: "empty" };
	}
	if (parsed.kind === "empty") return { value: null, options };
	if (parsed.kind === "value") return { value: parsed.value, options };
	// Option ids are never reused, so a new id is above both the counter and the ids in use.
	const used = options.map((option) => Number(option.id.slice(1)) + 1);
	const grown = withOptions(options, parsed.names, Math.max(firstFreeOption, ...used));
	const ids = optionIds(grown, parsed.names);
	return { value: type === "select" ? (ids[0] ?? null) : ids, options: grown };
}

function updateColumn(work: Work, input: Extract<OpInput, { op: "column.update" }>): void {
	const sheet = sheetOf(work.state, input.sheetId);
	const column = columnOf(sheet, input.columnId);
	const type = input.type ?? column.type;
	if (input.options !== undefined && !hasOptions(type)) {
		throw invalid(`A ${type} column has no options. Only select and multi_select have them.`);
	}

	const set: Extract<Op, { op: "column.update" }>["set"] = {};
	const prev: Extract<Op, { op: "column.update" }>["prev"] = {};
	if (input.name !== undefined && input.name !== column.name) {
		assertFreeName("column", input.name, sheet.columns, column.id);
		set.name = input.name;
		prev.name = column.name;
	}

	const firstFree = work.state.next.option;
	let options: readonly SelectOption[] = hasOptions(type)
		? input.options !== undefined
			? resolveOptionList(column, input.options, firstFree)
			: (column.options ?? [])
		: [];

	const typeChanged = type !== column.type;
	const cellUpdates: Op[] = [];
	if (typeChanged || input.options !== undefined) {
		for (const row of sheet.rows) {
			const old = row.cells[column.id];
			if (old === undefined) continue;
			const converted = convertCell(old, column, type, options, firstFree);
			options = converted.options;
			if (deepEqual(converted.value, old)) continue;
			cellUpdates.push({
				op: "row.update",
				sheetId: sheet.id,
				rowId: row.id,
				set: { [column.id]: converted.value },
				prev: { [column.id]: old },
			});
		}
	}

	if (typeChanged) {
		set.type = type;
		prev.type = column.type;
	}
	const optionsChanged = hasOptions(type) && !deepEqual(options, column.options);
	if (optionsChanged) set.options = [...options];
	if ((optionsChanged || typeChanged) && column.options !== undefined)
		prev.options = column.options;

	if (Object.keys(set).length > 0) {
		push(work, { op: "column.update", sheetId: sheet.id, columnId: column.id, set, prev });
	}
	for (const op of cellUpdates) push(work, op);
}

function prepareInput(work: Work, input: OpInput): void {
	switch (input.op) {
		case "workbook.update": {
			const set: { title?: string; info?: string } = {};
			const prev: { title?: string } = {};
			if (input.title !== undefined && input.title !== work.state.title) {
				set.title = input.title;
				prev.title = work.state.title;
			}
			if (input.info !== undefined && input.info !== work.state.info) set.info = input.info;
			if (Object.keys(set).length > 0) push(work, { op: "workbook.update", set, prev });
			return;
		}
		case "sheet.add": {
			assertFreeName("sheet", input.name, work.state.sheets);
			const after = input.after === undefined ? lastId(work.state.sheets) : input.after;
			if (after !== null) sheetOf(work.state, after);
			const id: SheetId = `s${work.state.next.sheet}`;
			push(work, { op: "sheet.add", sheet: { id, name: input.name }, after });
			for (const column of input.columns ?? []) addColumn(work, id, column, undefined);
			return;
		}
		case "sheet.update": {
			const sheet = sheetOf(work.state, input.sheetId);
			if (input.name === sheet.name) return;
			assertFreeName("sheet", input.name, work.state.sheets, sheet.id);
			push(work, {
				op: "sheet.update",
				sheetId: sheet.id,
				set: { name: input.name },
				prev: { name: sheet.name },
			});
			return;
		}
		case "sheet.delete":
			sheetOf(work.state, input.sheetId);
			push(work, { op: "sheet.delete", sheetId: input.sheetId });
			return;
		case "sheet.move": {
			sheetOf(work.state, input.sheetId);
			if (input.after !== null) sheetOf(work.state, input.after);
			if (input.after === input.sheetId) throw invalid("A sheet cannot follow itself.");
			if (predecessor(work.state.sheets, input.sheetId) === input.after) return;
			push(work, { op: "sheet.move", sheetId: input.sheetId, after: input.after });
			return;
		}
		case "column.add": {
			const { op: _op, sheetId, after, ...spec } = input;
			addColumn(work, sheetId, spec, after);
			return;
		}
		case "column.update":
			updateColumn(work, input);
			return;
		case "column.delete":
			columnOf(sheetOf(work.state, input.sheetId), input.columnId);
			push(work, { op: "column.delete", sheetId: input.sheetId, columnId: input.columnId });
			return;
		case "column.move": {
			const sheet = sheetOf(work.state, input.sheetId);
			columnOf(sheet, input.columnId);
			if (input.after !== null) columnOf(sheet, input.after);
			if (input.after === input.columnId) throw invalid("A column cannot follow itself.");
			if (predecessor(sheet.columns, input.columnId) === input.after) return;
			push(work, {
				op: "column.move",
				sheetId: sheet.id,
				columnId: input.columnId,
				after: input.after,
			});
			return;
		}
		case "row.add": {
			const sheet = sheetOf(work.state, input.sheetId);
			const after = input.after === undefined ? lastId(sheet.rows) : input.after;
			if (after !== null) rowOf(sheet, after);
			const body =
				input.body === undefined || input.body === null ? null : validateBody(input.body);
			const cells: Cells = {};
			for (const [columnId, value] of resolveCells(work, sheet.id, input.cells ?? {})) {
				if (value !== null) cells[columnId] = value;
			}
			const id: RowId = `r${work.state.next.row}`;
			push(work, { op: "row.add", sheetId: sheet.id, row: { id, cells }, after });
			if (body !== null) push(work, { op: "body.set", sheetId: sheet.id, rowId: id, body });
			return;
		}
		case "row.update": {
			const row = rowOf(sheetOf(work.state, input.sheetId), input.rowId);
			const set: Record<ColumnId, CellValue | null> = {};
			const prev: Record<ColumnId, CellValue | null> = {};
			for (const [columnId, value] of resolveCells(work, input.sheetId, input.cells)) {
				const old = row.cells[columnId] ?? null;
				if (deepEqual(value, old)) continue;
				set[columnId] = value;
				prev[columnId] = old;
			}
			if (Object.keys(set).length > 0) {
				push(work, { op: "row.update", sheetId: input.sheetId, rowId: row.id, set, prev });
			}
			return;
		}
		case "row.delete":
			rowOf(sheetOf(work.state, input.sheetId), input.rowId);
			push(work, { op: "row.delete", sheetId: input.sheetId, rowId: input.rowId });
			return;
		case "row.move": {
			const sheet = sheetOf(work.state, input.sheetId);
			rowOf(sheet, input.rowId);
			if (input.after !== null) rowOf(sheet, input.after);
			if (input.after === input.rowId) throw invalid("A row cannot follow itself.");
			if (predecessor(sheet.rows, input.rowId) === input.after) return;
			push(work, { op: "row.move", sheetId: sheet.id, rowId: input.rowId, after: input.after });
			return;
		}
		case "body.set": {
			const sheet = sheetOf(work.state, input.sheetId);
			rowOf(sheet, input.rowId);
			const body =
				input.body === undefined || input.body === null ? null : validateBody(input.body);
			if (deepEqual(body, sheet.bodies[input.rowId] ?? null)) return;
			push(work, { op: "body.set", sheetId: sheet.id, rowId: input.rowId, body });
			return;
		}
		case "change.annotate":
			if (input.rev > work.state.rev) {
				throw notFound(`Unknown revision ${input.rev}. The workbook is at ${work.state.rev}.`);
			}
			if (work.state.notes[input.rev] === input.reason) return;
			push(work, { op: "change.annotate", rev: input.rev, reason: input.reason });
			return;
		default: {
			const unknown: never = input;
			throw invalid(`Unknown operation: ${JSON.stringify(unknown)}`);
		}
	}
}

/**
 * Turns what a client sent into explicit operations. `ops` is empty when the inputs change
 * nothing. Throws `DomainError` when an input is invalid.
 */
export function prepare(state: Workbook, inputs: readonly OpInput[]): Draft {
	const work: Work = { state, ops: [] };
	for (const input of inputs) prepareInput(work, input);
	return { ops: work.ops, names: collectNames(state, work.state, work.ops) };
}

/** The draft of revision 1. `empty` comes from `emptyWorkbook`. */
export function prepareCreate(empty: Workbook, inputs: readonly OpInput[]): Draft {
	const draft = prepare(empty, inputs);
	return { ops: [{ op: "workbook.create", title: empty.title }, ...draft.ops], names: draft.names };
}

/** The draft that brings `state` back to the content of `target` (ADR 0006). */
export function prepareRestore(state: Workbook, target: Workbook): Draft {
	const ops = diff(state, target);
	return { ops, names: collectNames(state, ops.reduce(applyOp, state), ops) };
}
