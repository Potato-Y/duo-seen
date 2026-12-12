import { Popover } from "radix-ui";
import { POPOVER } from "../../shared/ui/classes.ts";
import { CellEditor, type CellEditorProps } from "./cell-editor.tsx";

/**
 * A cell editor that floats over its cell, so a multi-line text or an option list has room.
 * react-data-grid still owns the edit: Enter and a click outside save, Escape cancels.
 */
export function GridEditor({ rowHeight, ...props }: CellEditorProps & { rowHeight: number }) {
	return (
		<Popover.Root open>
			<Popover.Anchor className="absolute inset-0" />
			<Popover.Portal>
				<Popover.Content
					side="bottom"
					align="start"
					sideOffset={-rowHeight}
					className={`${POPOVER} min-w-[max(var(--radix-popover-trigger-width),16rem)] p-1.5`}
					onOpenAutoFocus={(event) => event.preventDefault()}
				>
					<CellEditor {...props} />
				</Popover.Content>
			</Popover.Portal>
		</Popover.Root>
	);
}
