import { COLUMN_TYPES, type ColumnType, ColumnTypeSchema, type SheetId } from "@duo-seen/core";
import { Plus } from "lucide-react";
import { Popover } from "radix-ui";
import { useId, useState } from "react";
import { m } from "../../shared/messages.ts";
import { BUTTON_GHOST, BUTTON_PRIMARY, INPUT, POPOVER } from "../../shared/ui/classes.ts";
import { useWrite } from "../workbook/index.ts";

/** A button that asks for a name and a type, then adds the column at the end. */
export function AddColumnButton({ sheetId }: { sheetId: SheetId }) {
	const write = useWrite();
	const [open, setOpen] = useState(false);
	const [name, setName] = useState("");
	const [type, setType] = useState<ColumnType>("text");
	const nameId = useId();
	const typeId = useId();

	return (
		<Popover.Root
			open={open}
			onOpenChange={(next) => {
				setOpen(next);
				if (next) {
					setName("");
					setType("text");
				}
			}}
		>
			<Popover.Trigger asChild>
				<button type="button" className={BUTTON_GHOST}>
					<Plus size={14} />
					{m.newColumn}
				</button>
			</Popover.Trigger>
			<Popover.Portal>
				<Popover.Content align="start" sideOffset={4} className={`${POPOVER} w-64 p-3`}>
					<form
						className="flex flex-col gap-2"
						onSubmit={async (event) => {
							event.preventDefault();
							const trimmed = name.trim();
							if (trimmed === "") return;
							const change = await write([{ op: "column.add", sheetId, name: trimmed, type }]);
							if (change !== undefined) setOpen(false);
						}}
					>
						<label htmlFor={nameId} className="text-xs font-medium text-neutral-500">
							{m.columnName}
						</label>
						<input
							id={nameId}
							className={INPUT}
							value={name}
							onChange={(event) => setName(event.target.value)}
						/>
						<label htmlFor={typeId} className="text-xs font-medium text-neutral-500">
							{m.columnType}
						</label>
						<select
							id={typeId}
							className={INPUT}
							value={type}
							onChange={(event) => setType(ColumnTypeSchema.parse(event.target.value))}
						>
							{COLUMN_TYPES.map((option) => (
								<option key={option} value={option}>
									{m.columnTypes[option]}
								</option>
							))}
						</select>
						<button
							type="submit"
							className={`${BUTTON_PRIMARY} mt-1 justify-center`}
							disabled={name.trim() === ""}
						>
							{m.addColumn}
						</button>
					</form>
				</Popover.Content>
			</Popover.Portal>
		</Popover.Root>
	);
}
