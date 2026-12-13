import * as z from "zod";
import {
	ActorSchema,
	BodySchema,
	CellValueSchema,
	ColumnIdSchema,
	ColumnSchema,
	ColumnTypeSchema,
	RowIdSchema,
	RowSchema,
	SelectOptionSchema,
	SheetIdSchema,
} from "./model.ts";

// Operations as they are stored in changes.jsonl. Every schema is strict: a field that this
// version does not know stops the load instead of being ignored (ADR 0004).

const CellPatchSchema = z.record(ColumnIdSchema, CellValueSchema.nullable());

const ColumnPatchSchema = z.strictObject({
	name: z.string().optional(),
	type: ColumnTypeSchema.optional(),
	options: z.array(SelectOptionSchema).optional(),
});

export const OpSchema = z.discriminatedUnion("op", [
	z.strictObject({ op: z.literal("workbook.create"), title: z.string() }),
	z.strictObject({
		op: z.literal("workbook.update"),
		set: z.strictObject({ title: z.string().optional(), info: z.string().optional() }),
		prev: z.strictObject({ title: z.string().optional() }),
	}),
	z.strictObject({
		op: z.literal("sheet.add"),
		sheet: z.strictObject({ id: SheetIdSchema, name: z.string() }),
		after: SheetIdSchema.nullable(),
	}),
	z.strictObject({
		op: z.literal("sheet.update"),
		sheetId: SheetIdSchema,
		set: z.strictObject({ name: z.string() }),
		prev: z.strictObject({ name: z.string() }),
	}),
	z.strictObject({ op: z.literal("sheet.delete"), sheetId: SheetIdSchema }),
	z.strictObject({
		op: z.literal("sheet.move"),
		sheetId: SheetIdSchema,
		after: SheetIdSchema.nullable(),
	}),
	z.strictObject({
		op: z.literal("column.add"),
		sheetId: SheetIdSchema,
		column: ColumnSchema,
		after: ColumnIdSchema.nullable(),
	}),
	z.strictObject({
		op: z.literal("column.update"),
		sheetId: SheetIdSchema,
		columnId: ColumnIdSchema,
		set: ColumnPatchSchema,
		prev: ColumnPatchSchema,
	}),
	z.strictObject({
		op: z.literal("column.delete"),
		sheetId: SheetIdSchema,
		columnId: ColumnIdSchema,
	}),
	z.strictObject({
		op: z.literal("column.move"),
		sheetId: SheetIdSchema,
		columnId: ColumnIdSchema,
		after: ColumnIdSchema.nullable(),
	}),
	z.strictObject({
		op: z.literal("row.add"),
		sheetId: SheetIdSchema,
		row: RowSchema,
		after: RowIdSchema.nullable(),
	}),
	z.strictObject({
		op: z.literal("row.update"),
		sheetId: SheetIdSchema,
		rowId: RowIdSchema,
		set: CellPatchSchema,
		prev: CellPatchSchema,
	}),
	z.strictObject({ op: z.literal("row.delete"), sheetId: SheetIdSchema, rowId: RowIdSchema }),
	z.strictObject({
		op: z.literal("row.move"),
		sheetId: SheetIdSchema,
		rowId: RowIdSchema,
		after: RowIdSchema.nullable(),
	}),
	z.strictObject({
		op: z.literal("body.set"),
		sheetId: SheetIdSchema,
		rowId: RowIdSchema,
		body: BodySchema.nullable(),
	}),
	z.strictObject({
		op: z.literal("change.annotate"),
		rev: z.int().positive(),
		reason: z.string(),
	}),
]);
export type Op = z.infer<typeof OpSchema>;
export type OpKind = Op["op"];

export const ChangeSchema = z.strictObject({
	rev: z.int().positive(),
	ts: z.string(),
	actor: ActorSchema,
	reason: z.string().nullable(),
	ops: z.array(OpSchema).min(1),
	/** The display name, at the time of the change, of every id that `ops` mention. */
	names: z.record(z.string(), z.string()),
	/** Present on a restore: the revision that was restored. */
	restore: z.int().positive().optional(),
});
export type Change = z.infer<typeof ChangeSchema>;

/** What `prepare` and `prepareRestore` return: a change without its envelope. */
export type Draft = Pick<Change, "ops" | "names">;

// Inputs as a client sends them. `prepare` turns them into operations.

export const MAX_NAME_LENGTH = 100;
export const MAX_TITLE_LENGTH = 200;
export const MAX_REASON_LENGTH = 2000;
export const MAX_INFO_LENGTH = 200_000;
export const MAX_CELL_LENGTH = 50_000;
export const MAX_INPUTS = 10_000;

const NameSchema = z.string().trim().min(1).max(MAX_NAME_LENGTH);

/** `null` clears the cell. A select cell takes an option name, a multi_select cell an array of names. */
export const CellInputSchema = z.union([
	z.string().max(MAX_CELL_LENGTH),
	z.number(),
	z.boolean(),
	z.array(z.string().max(MAX_NAME_LENGTH)),
	z.null(),
]);
export type CellInput = z.infer<typeof CellInputSchema>;

const CellInputsSchema = z.record(ColumnIdSchema, CellInputSchema);

const NewColumnSchema = z.strictObject({
	name: NameSchema,
	type: ColumnTypeSchema,
	options: z.array(NameSchema).optional(),
});
export type NewColumn = z.infer<typeof NewColumnSchema>;

export const OpInputSchema = z.discriminatedUnion("op", [
	z.strictObject({
		op: z.literal("workbook.update"),
		title: z.string().trim().min(1).max(MAX_TITLE_LENGTH).optional(),
		info: z.string().max(MAX_INFO_LENGTH).optional(),
	}),
	z.strictObject({
		op: z.literal("sheet.add"),
		name: NameSchema,
		columns: z.array(NewColumnSchema).optional(),
		after: SheetIdSchema.nullable().optional(),
	}),
	z.strictObject({ op: z.literal("sheet.update"), sheetId: SheetIdSchema, name: NameSchema }),
	z.strictObject({ op: z.literal("sheet.delete"), sheetId: SheetIdSchema }),
	z.strictObject({
		op: z.literal("sheet.move"),
		sheetId: SheetIdSchema,
		after: SheetIdSchema.nullable(),
	}),
	z.strictObject({
		op: z.literal("column.add"),
		sheetId: SheetIdSchema,
		...NewColumnSchema.shape,
		after: ColumnIdSchema.nullable().optional(),
	}),
	z.strictObject({
		op: z.literal("column.update"),
		sheetId: SheetIdSchema,
		columnId: ColumnIdSchema,
		name: NameSchema.optional(),
		type: ColumnTypeSchema.optional(),
		options: z.array(z.strictObject({ id: z.string().optional(), name: NameSchema })).optional(),
	}),
	z.strictObject({
		op: z.literal("column.delete"),
		sheetId: SheetIdSchema,
		columnId: ColumnIdSchema,
	}),
	z.strictObject({
		op: z.literal("column.move"),
		sheetId: SheetIdSchema,
		columnId: ColumnIdSchema,
		after: ColumnIdSchema.nullable(),
	}),
	z.strictObject({
		op: z.literal("row.add"),
		sheetId: SheetIdSchema,
		cells: CellInputsSchema.optional(),
		body: z.unknown().optional(),
		after: RowIdSchema.nullable().optional(),
	}),
	z.strictObject({
		op: z.literal("row.update"),
		sheetId: SheetIdSchema,
		rowId: RowIdSchema,
		cells: CellInputsSchema,
	}),
	z.strictObject({ op: z.literal("row.delete"), sheetId: SheetIdSchema, rowId: RowIdSchema }),
	z.strictObject({
		op: z.literal("row.move"),
		sheetId: SheetIdSchema,
		rowId: RowIdSchema,
		after: RowIdSchema.nullable(),
	}),
	z.strictObject({
		op: z.literal("body.set"),
		sheetId: SheetIdSchema,
		rowId: RowIdSchema,
		body: z.unknown(),
	}),
	z.strictObject({
		op: z.literal("change.annotate"),
		rev: z.int().positive(),
		reason: z.string().trim().min(1).max(MAX_REASON_LENGTH),
	}),
]);
export type OpInput = z.infer<typeof OpInputSchema>;

export const OpInputsSchema = z.array(OpInputSchema).min(1).max(MAX_INPUTS);
