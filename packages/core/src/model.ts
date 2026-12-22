import * as z from "zod";

function idSchema<P extends string>(prefix: P) {
	const pattern = new RegExp(`^${prefix}[1-9]\\d*$`);
	return z.custom<`${P}${number}`>(
		(value) => typeof value === "string" && pattern.test(value),
		`Expected an id like "${prefix}1".`,
	);
}

export const SheetIdSchema = idSchema("s");
export const ColumnIdSchema = idSchema("c");
export const RowIdSchema = idSchema("r");
export const OptionIdSchema = idSchema("o");

export type SheetId = z.infer<typeof SheetIdSchema>;
export type ColumnId = z.infer<typeof ColumnIdSchema>;
export type RowId = z.infer<typeof RowIdSchema>;
export type OptionId = z.infer<typeof OptionIdSchema>;

/** The folder name of a workbook. Letters, digits, and hyphens, in Unicode NFC. */
export const WORKBOOK_ID_PATTERN = /^[\p{L}\p{N}][\p{L}\p{N}-]{0,63}$/u;
export const WorkbookIdSchema = z
	.string()
	.refine((value) => WORKBOOK_ID_PATTERN.test(value) && value === value.normalize("NFC"), {
		message: "Invalid workbook id.",
	})
	.brand<"WorkbookId">();
export type WorkbookId = z.infer<typeof WorkbookIdSchema>;

/** Before a workbook id, it makes the reference that a person gives to an agent (ADR 0019). */
export const WORKBOOK_REFERENCE_PREFIX = "duo-seen:";

export const COLUMN_TYPES = [
	"text",
	"number",
	"checkbox",
	"date",
	"select",
	"multi_select",
	"url",
] as const;
export const ColumnTypeSchema = z.enum(COLUMN_TYPES);
export type ColumnType = z.infer<typeof ColumnTypeSchema>;

export function hasOptions(type: ColumnType): type is "select" | "multi_select" {
	return type === "select" || type === "multi_select";
}

export const SelectOptionSchema = z.strictObject({ id: OptionIdSchema, name: z.string() });
export type SelectOption = z.infer<typeof SelectOptionSchema>;

export const ColumnSchema = z.strictObject({
	id: ColumnIdSchema,
	name: z.string(),
	type: ColumnTypeSchema,
	options: z.array(SelectOptionSchema).optional(),
});
/** `options` is present exactly when `type` is `select` or `multi_select`. */
export type Column = z.infer<typeof ColumnSchema>;

/** A `select` cell holds an option id. A `multi_select` cell holds an array of option ids. */
export const CellValueSchema = z.union([
	z.string(),
	z.number(),
	z.boolean(),
	z.array(OptionIdSchema),
]);
export type CellValue = z.infer<typeof CellValueSchema>;

export const CellsSchema = z.record(ColumnIdSchema, CellValueSchema);
export type Cells = z.infer<typeof CellsSchema>;

export const RowSchema = z.strictObject({ id: RowIdSchema, cells: CellsSchema });
export type Row = z.infer<typeof RowSchema>;

export const BodyElementSchema = z.strictObject({
	type: z.string(),
	props: z.record(z.string(), z.unknown()),
	children: z.array(z.string()).optional(),
});
export const BodySchema = z.strictObject({
	root: z.string(),
	elements: z.record(z.string(), BodyElementSchema),
});
export type BodyElement = z.infer<typeof BodyElementSchema>;
/** The static subset of a json-render spec that we store (ADR 0010). */
export type Body = z.infer<typeof BodySchema>;

export const ActorSchema = z.strictObject({
	kind: z.enum(["user", "agent", "guest"]),
	name: z.string(),
});
export type Actor = z.infer<typeof ActorSchema>;

export type Sheet = {
	readonly id: SheetId;
	readonly name: string;
	readonly columns: readonly Column[];
	readonly rows: readonly Row[];
	readonly bodies: Readonly<Record<RowId, Body>>;
};

export type IdCounters = {
	readonly sheet: number;
	readonly column: number;
	readonly row: number;
	readonly option: number;
};

export type Workbook = {
	readonly id: WorkbookId;
	readonly title: string;
	/** Markdown shown at the top of the workbook page. */
	readonly info: string;
	/** The number of changes applied. */
	readonly rev: number;
	readonly createdAt: string;
	readonly updatedAt: string;
	readonly sheets: readonly Sheet[];
	/** The number that the next new id of each kind gets. Ids are never reused. */
	readonly next: IdCounters;
	/** Edited descriptions of earlier changes, by `rev`. */
	readonly notes: Readonly<Record<number, string>>;
};

export function findSheet(workbook: Workbook, sheetId: SheetId): Sheet | undefined {
	return workbook.sheets.find((sheet) => sheet.id === sheetId);
}

export function findColumn(sheet: Sheet, columnId: ColumnId): Column | undefined {
	return sheet.columns.find((column) => column.id === columnId);
}

export function findRow(sheet: Sheet, rowId: RowId): Row | undefined {
	return sheet.rows.find((row) => row.id === rowId);
}

/** Structural equality for the JSON values that state holds. */
export function deepEqual(a: unknown, b: unknown): boolean {
	if (a === b) return true;
	if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
	if (Array.isArray(a) !== Array.isArray(b)) return false;
	const keysA = Object.keys(a);
	const keysB = Object.keys(b);
	if (keysA.length !== keysB.length) return false;
	const recordA: Record<string, unknown> = { ...a };
	const recordB: Record<string, unknown> = { ...b };
	return keysA.every((key) => key in recordB && deepEqual(recordA[key], recordB[key]));
}
