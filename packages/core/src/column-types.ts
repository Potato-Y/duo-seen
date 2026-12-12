import { invalid } from "./errors.ts";
import type { CellValue, Column, ColumnType } from "./model.ts";
import type { CellInput } from "./ops.ts";

// One `parse` case and one `format` case per column type. Adding a type means adding a case
// to each switch. The compiler reports a missing case.

export type ParsedCell =
	| { readonly kind: "empty" }
	| { readonly kind: "value"; readonly value: string | number | boolean }
	/** Option names of a select or multi_select cell. The caller resolves them to option ids. */
	| { readonly kind: "options"; readonly names: readonly string[] };

const EMPTY: ParsedCell = { kind: "empty" };
const URL_PATTERN = /^(https?:\/\/|mailto:)\S+$/i;
const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const TRUE_WORDS = new Set(["true", "1", "yes", "y"]);
const FALSE_WORDS = new Set(["false", "0", "no", "n"]);

export function isSafeUrl(text: string): boolean {
	return URL_PATTERN.test(text);
}

function isRealDate(text: string): boolean {
	const match = DATE_PATTERN.exec(text);
	if (match === null) return false;
	const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
	const date = new Date(Date.UTC(year, month - 1, day));
	return (
		date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
	);
}

function optionNames(input: Exclude<CellInput, null>): string[] {
	const parts = Array.isArray(input) ? input : String(input).split(",");
	const names = parts.map((part) => part.trim()).filter((part) => part !== "");
	for (const name of names) {
		if (name.includes(",")) throw invalid(`An option name cannot contain a comma: "${name}".`);
	}
	return [...new Set(names)];
}

/** Turns what a client sent for one cell into a stored value or into option names. */
export function parseCell(type: ColumnType, input: CellInput): ParsedCell {
	if (input === null) return EMPTY;
	if (Array.isArray(input) && type !== "multi_select" && type !== "select") {
		throw invalid(`A ${type} cell takes a single value, not a list.`);
	}
	const text = Array.isArray(input) ? "" : String(input).trim();
	switch (type) {
		case "text": {
			// Keep the text as the client sent it. Only an empty string means an empty cell.
			const raw = String(input);
			return raw === "" ? EMPTY : { kind: "value", value: raw };
		}
		case "number": {
			if (text === "") return EMPTY;
			const value = typeof input === "number" ? input : Number(text);
			if (typeof input === "boolean" || !Number.isFinite(value)) {
				throw invalid(`"${text}" is not a number.`);
			}
			return { kind: "value", value };
		}
		case "checkbox": {
			if (typeof input === "boolean") return { kind: "value", value: input };
			const word = text.toLowerCase();
			if (word === "") return EMPTY;
			if (TRUE_WORDS.has(word)) return { kind: "value", value: true };
			if (FALSE_WORDS.has(word)) return { kind: "value", value: false };
			throw invalid(`"${text}" is not a checkbox value. Use true or false.`);
		}
		case "date":
			if (text === "") return EMPTY;
			if (!isRealDate(text)) throw invalid(`"${text}" is not a date. Use YYYY-MM-DD.`);
			return { kind: "value", value: text };
		case "url":
			if (text === "") return EMPTY;
			if (!isSafeUrl(text)) {
				throw invalid(`"${text}" is not a URL. It must start with http://, https://, or mailto:.`);
			}
			return { kind: "value", value: text };
		case "select": {
			const names = optionNames(input);
			if (names.length > 1) throw invalid("A select cell takes one option.");
			return names.length === 0 ? EMPTY : { kind: "options", names };
		}
		case "multi_select": {
			const names = optionNames(input);
			return names.length === 0 ? EMPTY : { kind: "options", names };
		}
		default: {
			const unknown: never = type;
			throw invalid(`Unknown column type: ${String(unknown)}`);
		}
	}
}

function optionName(column: Column, id: string): string {
	return column.options?.find((option) => option.id === id)?.name ?? id;
}

/** The text form of a cell: what CSV, export, search, and MCP results show. */
export function formatCell(value: CellValue | undefined, column: Column): string {
	switch (column.type) {
		case "checkbox":
			return value === true ? "true" : "false";
		case "select":
			return typeof value === "string" ? optionName(column, value) : "";
		case "multi_select":
			return Array.isArray(value) ? value.map((id) => optionName(column, id)).join(", ") : "";
		case "text":
		case "number":
		case "date":
		case "url":
			return value === undefined || Array.isArray(value) ? "" : String(value);
		default: {
			const unknown: never = column.type;
			return String(unknown);
		}
	}
}
