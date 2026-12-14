import { type CellInput, type CellValue, type Column, isSafeUrl } from "@duo-seen/core";
import { ExternalLink } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { isComposing } from "../../shared/keys.ts";
import { m } from "../../shared/messages.ts";
import { FOCUS } from "../../shared/ui/classes.ts";
import { CellEditor, CellView } from "../grid/index.ts";

type FieldEditorProps = {
	column: Column;
	value: CellValue | undefined;
	onCommit(input: CellInput): void;
};

/**
 * One cell of the row form, with the grid's renderer and editor. Like the grid, Enter or a
 * click outside saves, and Escape cancels.
 */
export function FieldEditor({ column, value, onCommit }: FieldEditorProps) {
	const [editing, setEditing] = useState(false);
	const draft = useRef<{ input: CellInput } | null>(null);
	const pressedInside = useRef(false);

	const finish = useCallback(
		(commit: boolean) => {
			const pending = draft.current;
			draft.current = null;
			setEditing(false);
			if (commit && pending !== null) onCommit(pending.input);
		},
		[onCommit],
	);

	useEffect(() => {
		if (!editing) return;
		// Runs after React's capture handlers, which also see clicks in the editor's portals.
		const onMouseDown = () => {
			if (!pressedInside.current) finish(true);
			pressedInside.current = false;
		};
		document.addEventListener("mousedown", onMouseDown);
		return () => document.removeEventListener("mousedown", onMouseDown);
	}, [editing, finish]);

	if (column.type === "checkbox") {
		return <CellView column={column} value={value} onToggle={onCommit} />;
	}

	if (editing) {
		return (
			// biome-ignore lint/a11y/noStaticElementInteractions: keys and clicks are handled for the editor inside.
			<div
				onMouseDownCapture={() => {
					pressedInside.current = true;
				}}
				onKeyDown={(event) => {
					if (event.key === "Escape") finish(false);
					if (event.key === "Enter" && !isComposing(event)) finish(true);
				}}
			>
				<CellEditor
					column={column}
					value={value}
					onChange={(input, commit) => {
						draft.current = { input };
						if (commit === true) finish(true);
					}}
				/>
			</div>
		);
	}

	const url = column.type === "url" && typeof value === "string" && isSafeUrl(value) ? value : null;
	return (
		<div className="flex min-h-8 items-center gap-1">
			<button
				type="button"
				aria-label={m.editCell(column.name)}
				className={`min-h-8 min-w-0 flex-1 rounded px-1.5 py-1 text-left hover:bg-neutral-100 ${FOCUS} ${column.type === "text" ? "whitespace-pre-wrap" : ""}`}
				onClick={() => setEditing(true)}
			>
				{column.type === "text" ? (
					<span className="break-words">{typeof value === "string" ? value : ""}</span>
				) : column.type === "url" ? (
					<span className="block truncate">{typeof value === "string" ? value : ""}</span>
				) : (
					<CellView column={column} value={value} onToggle={onCommit} />
				)}
			</button>
			{url !== null && (
				<a
					href={url}
					target="_blank"
					rel="noreferrer noopener"
					aria-label={url}
					title={url}
					className={`inline-flex size-7 items-center justify-center rounded-md text-neutral-500 hover:bg-neutral-100 ${FOCUS}`}
				>
					<ExternalLink size={14} />
				</a>
			)}
		</div>
	);
}
