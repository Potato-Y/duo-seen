import type { CellInput, CellValue, Column } from "@duo-seen/core";
import { Check, Plus, X } from "lucide-react";
import { type KeyboardEvent, useId, useState } from "react";
import { isComposing } from "../../shared/keys.ts";
import { m } from "../../shared/messages.ts";
import { INPUT } from "../../shared/ui/classes.ts";
import { optionColor } from "./option-color.ts";

/** Enter on an option button picks it. It must not also reach the host, which would save. */
function keepEnter(event: KeyboardEvent): void {
	if (event.key === "Enter") event.stopPropagation();
}

type OptionsEditorProps = {
	column: Column;
	value: CellValue | undefined;
	onChange(input: CellInput, commit?: boolean): void;
};

/**
 * Picks options for a select or multi_select cell, or creates one from the typed text.
 * A select cell is written on the first pick. A multi_select cell collects picks until the
 * person presses Enter on an empty search or clicks outside.
 */
export function OptionsEditor({ column, value, onChange }: OptionsEditorProps) {
	const options = column.options ?? [];
	const multi = column.type === "multi_select";
	const [query, setQuery] = useState("");
	const [picked, setPicked] = useState<readonly string[]>(() => {
		const ids = Array.isArray(value) ? value : typeof value === "string" ? [value] : [];
		return options.filter((option) => ids.includes(option.id)).map((option) => option.name);
	});
	const listId = useId();

	const typed = query.trim();
	const lower = typed.toLowerCase();
	// An option that the person just created is not in the column until the cell is written.
	const created = picked.filter(
		(name) => !options.some((option) => option.name.toLowerCase() === name.toLowerCase()),
	);
	const listed: readonly { id?: string; name: string }[] = [
		...options,
		...created.map((name) => ({ name })),
	];
	const shown = listed.filter((option) => option.name.toLowerCase().includes(lower));
	const exact = listed.find((option) => option.name.toLowerCase() === lower);
	const canCreate = typed !== "" && exact === undefined && !typed.includes(",");

	const choose = (name: string) => {
		setQuery("");
		if (!multi) {
			onChange(name, true);
			return;
		}
		const next = picked.includes(name) ? picked.filter((p) => p !== name) : [...picked, name];
		setPicked(next);
		onChange(next);
	};

	return (
		<div className="flex w-full min-w-56 flex-col gap-1">
			<input
				aria-label={m.searchOrCreate}
				aria-controls={listId}
				// biome-ignore lint/a11y/noAutofocus: an editor opens because the person asked for it.
				autoFocus
				className={INPUT}
				placeholder={m.searchOrCreate}
				value={query}
				onChange={(event) => setQuery(event.target.value)}
				onKeyDown={(event) => {
					if (event.key !== "Enter" || typed === "") return;
					// The grid closes the editor on Enter. An Enter that only ends a syllable must not reach it.
					if (isComposing(event)) {
						event.stopPropagation();
						return;
					}
					// Enter on typed text picks or creates an option instead of closing the editor.
					event.stopPropagation();
					event.preventDefault();
					if (exact !== undefined) choose(exact.name);
					else if (canCreate) choose(typed);
				}}
			/>
			<div id={listId} className="flex max-h-60 flex-col overflow-y-auto">
				{shown.map((option) => {
					const selected = picked.includes(option.name);
					return (
						<button
							key={option.id ?? option.name}
							type="button"
							aria-pressed={selected}
							className="flex items-center gap-2 rounded px-2 py-1 text-left hover:bg-neutral-100 focus-visible:bg-neutral-100 focus-visible:outline-none"
							onClick={() => choose(option.name)}
							onKeyDown={keepEnter}
						>
							<span
								className={`truncate rounded px-1.5 py-px text-xs ${option.id === undefined ? "bg-neutral-100 text-neutral-700" : optionColor(option.id)}`}
							>
								{option.name}
							</span>
							{selected && <Check size={14} className="ml-auto shrink-0 text-neutral-500" />}
						</button>
					);
				})}
				{shown.length === 0 && !canCreate && (
					<p className="px-2 py-1 text-neutral-400">{m.noOptions}</p>
				)}
				{canCreate && (
					<button
						type="button"
						className="flex items-center gap-2 rounded px-2 py-1 text-left hover:bg-neutral-100 focus-visible:bg-neutral-100 focus-visible:outline-none"
						onClick={() => choose(typed)}
						onKeyDown={keepEnter}
					>
						<Plus size={14} className="text-neutral-500" />
						{m.createOption(typed)}
					</button>
				)}
				{picked.length > 0 && (
					<button
						type="button"
						className="flex items-center gap-2 rounded px-2 py-1 text-left text-neutral-500 hover:bg-neutral-100 focus-visible:bg-neutral-100 focus-visible:outline-none"
						onClick={() => {
							setPicked([]);
							onChange(null, !multi);
						}}
					>
						<X size={14} />
						{m.clearCell}
					</button>
				)}
			</div>
		</div>
	);
}
