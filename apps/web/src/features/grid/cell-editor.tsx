import type { CellInput, CellValue, Column } from "@duo-seen/core";
import { useState } from "react";
import { m } from "../../shared/messages.ts";
import { INPUT } from "../../shared/ui/classes.ts";
import { OptionsEditor } from "./options-editor.tsx";

export type CellEditorProps = {
	column: Column;
	value: CellValue | undefined;
	/**
	 * Reports what the person entered. With `commit`, the edit is finished and is written now.
	 * Otherwise the host writes the last input when the person presses Enter or clicks outside.
	 */
	onChange(input: CellInput, commit?: boolean): void;
};

function initialText(value: CellValue | undefined): string {
	return value === undefined || Array.isArray(value) ? "" : String(value);
}

/** The editor of one cell. One case per column type. The host handles Enter and Escape. */
export function CellEditor({ column, value, onChange }: CellEditorProps) {
	const [text, setText] = useState(() => initialText(value));
	const update = (next: string) => {
		setText(next);
		onChange(next === "" ? null : next);
	};
	const label = m.editCell(column.name);

	switch (column.type) {
		case "text":
			return (
				<textarea
					aria-label={label}
					// biome-ignore lint/a11y/noAutofocus: an editor opens because the person asked for it.
					autoFocus
					rows={Math.min(8, Math.max(2, text.split("\n").length))}
					className={`${INPUT} resize-y`}
					value={text}
					onChange={(event) => update(event.target.value)}
					onFocus={(event) => event.target.select()}
					onKeyDown={(event) => {
						// Shift+Enter is a line break. Plain Enter reaches the host and saves.
						if (event.key === "Enter" && event.shiftKey) event.stopPropagation();
					}}
				/>
			);
		case "number":
		case "date":
		case "url":
			return (
				<input
					aria-label={label}
					// biome-ignore lint/a11y/noAutofocus: an editor opens because the person asked for it.
					autoFocus
					type={column.type === "date" ? "date" : "text"}
					inputMode={
						column.type === "number" ? "decimal" : column.type === "url" ? "url" : undefined
					}
					className={`${INPUT} ${column.type === "number" ? "text-right tabular-nums" : ""}`}
					value={text}
					onChange={(event) => update(event.target.value)}
				/>
			);
		case "checkbox":
			return (
				<input
					type="checkbox"
					aria-label={label}
					className="size-4 accent-neutral-800"
					checked={value === true}
					onChange={(event) => onChange(event.target.checked, true)}
				/>
			);
		case "select":
		case "multi_select":
			return <OptionsEditor column={column} value={value} onChange={onChange} />;
		default: {
			const unknown: never = column.type;
			return unknown;
		}
	}
}
