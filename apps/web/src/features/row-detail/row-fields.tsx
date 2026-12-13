import type { CellInput, Row, Sheet } from "@duo-seen/core";
import { ColumnTypeIcon } from "../grid/index.ts";
import { useWrite } from "../workbook/index.ts";
import { FieldEditor } from "./field-editor.tsx";

/** The cells of one row as a form, one field per column. */
export function RowFields({ sheet, row }: { sheet: Sheet; row: Row }) {
	const write = useWrite();
	return (
		<dl className="grid grid-cols-[minmax(5rem,8rem)_1fr] items-start gap-x-3 gap-y-1">
			{sheet.columns.map((column) => (
				<div key={column.id} className="contents">
					<dt className="flex min-h-8 items-center gap-1.5 text-neutral-500">
						<ColumnTypeIcon type={column.type} />
						<span className="truncate">{column.name}</span>
					</dt>
					<dd className="min-w-0">
						<FieldEditor
							column={column}
							value={row.cells[column.id]}
							onCommit={(input: CellInput) =>
								void write([
									{
										op: "row.update",
										sheetId: sheet.id,
										rowId: row.id,
										cells: { [column.id]: input },
									},
								])
							}
						/>
					</dd>
				</div>
			))}
		</dl>
	);
}
