import type { Column, ColumnType } from "@duo-seen/core";

/** The dialog that the column menu opened, if any. */
export type ColumnDialog =
	| { readonly kind: "rename" | "options" | "delete"; readonly column: Column }
	| { readonly kind: "type"; readonly column: Column; readonly type: ColumnType }
	| null;
