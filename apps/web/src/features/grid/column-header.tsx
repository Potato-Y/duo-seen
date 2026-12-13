import { COLUMN_TYPES, type Column, type ColumnId, hasOptions } from "@duo-seen/core";
import { ArrowLeft, ArrowRight, List, Pencil, Shapes, Trash2 } from "lucide-react";
import { m } from "../../shared/messages.ts";
import { FOCUS } from "../../shared/ui/classes.ts";
import { Menu, type MenuEntry } from "../../shared/ui/menu.tsx";
import type { ColumnDialog } from "./column-dialog.ts";
import { ColumnTypeIcon } from "./column-type-icon.tsx";

type ColumnHeaderProps = {
	column: Column;
	/** The columns beside this one, `undefined` at an edge. */
	left: ColumnId | undefined;
	right: ColumnId | undefined;
	onOpen(dialog: ColumnDialog): void;
	/** Puts the column in the place of `target`. */
	onMove(target: ColumnId): void;
};

/** A header cell. A click opens the column menu. */
export function ColumnHeader({ column, left, right, onOpen, onMove }: ColumnHeaderProps) {
	const entries: MenuEntry[] = [
		{
			kind: "item",
			label: m.renameColumn,
			icon: <Pencil size={14} />,
			onSelect: () => onOpen({ kind: "rename", column }),
		},
		{
			kind: "sub",
			label: m.changeType,
			icon: <Shapes size={14} />,
			entries: COLUMN_TYPES.filter((type) => type !== column.type).map((type) => ({
				kind: "item",
				label: m.columnTypes[type],
				icon: <ColumnTypeIcon type={type} />,
				onSelect: () => onOpen({ kind: "type", column, type }),
			})),
		},
		...(hasOptions(column.type)
			? [
					{
						kind: "item" as const,
						label: m.editOptions,
						icon: <List size={14} />,
						onSelect: () => onOpen({ kind: "options", column }),
					},
				]
			: []),
		{ kind: "separator" },
		{
			kind: "item",
			label: m.moveLeft,
			icon: <ArrowLeft size={14} />,
			disabled: left === undefined,
			onSelect: () => left !== undefined && onMove(left),
		},
		{
			kind: "item",
			label: m.moveRight,
			icon: <ArrowRight size={14} />,
			disabled: right === undefined,
			onSelect: () => right !== undefined && onMove(right),
		},
		{ kind: "separator" },
		{
			kind: "item",
			label: m.deleteColumn,
			icon: <Trash2 size={14} />,
			danger: true,
			onSelect: () => onOpen({ kind: "delete", column }),
		},
	];
	return (
		// The grid moves its active cell on arrow keys. Keys inside the menu stay in the menu.
		// biome-ignore lint/a11y/noStaticElementInteractions: this only stops propagation.
		<div className="h-full" onKeyDown={(event) => event.stopPropagation()}>
			<Menu
				entries={entries}
				trigger={
					<button
						type="button"
						aria-label={m.columnOptions(column.name)}
						className={`flex h-full w-full items-center gap-1.5 text-left font-medium text-neutral-600 hover:bg-neutral-100 ${FOCUS}`}
					>
						<ColumnTypeIcon type={column.type} />
						<span className="truncate">{column.name}</span>
					</button>
				}
			/>
		</div>
	);
}
