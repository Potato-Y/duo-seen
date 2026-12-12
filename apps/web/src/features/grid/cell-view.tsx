import { type CellValue, type Column, isSafeUrl } from "@duo-seen/core";
import { optionColor } from "./option-color.ts";

type CellViewProps = {
	column: Column;
	value: CellValue | undefined;
	/** Called when the person toggles a checkbox cell. */
	onToggle(checked: boolean): void;
	tabIndex?: number;
};

/** How one cell looks when it is not being edited. One case per column type. */
export function CellView({ column, value, onToggle, tabIndex }: CellViewProps) {
	switch (column.type) {
		case "text":
			return <span className="block truncate">{typeof value === "string" ? value : ""}</span>;
		case "number":
			return (
				<span className="block truncate text-right tabular-nums">
					{typeof value === "number" ? String(value) : ""}
				</span>
			);
		case "checkbox":
			return (
				<span className="flex h-full items-center">
					<input
						type="checkbox"
						aria-label={column.name}
						tabIndex={tabIndex}
						className="size-4 accent-neutral-800"
						checked={value === true}
						onChange={(event) => onToggle(event.target.checked)}
					/>
				</span>
			);
		case "date":
			return (
				<span className="block truncate tabular-nums">
					{typeof value === "string" ? value : ""}
				</span>
			);
		case "select":
		case "multi_select": {
			const ids = Array.isArray(value) ? value : typeof value === "string" ? [value] : [];
			return (
				<span className="flex items-center gap-1 overflow-hidden">
					{ids.map((id) => (
						<span key={id} className={`shrink-0 rounded px-1.5 py-px text-xs ${optionColor(id)}`}>
							{column.options?.find((option) => option.id === id)?.name ?? id}
						</span>
					))}
				</span>
			);
		}
		case "url":
			if (typeof value !== "string") return null;
			return isSafeUrl(value) ? (
				<a
					href={value}
					target="_blank"
					rel="noreferrer noopener"
					tabIndex={tabIndex}
					className="block truncate text-blue-700 underline decoration-blue-300 hover:decoration-blue-700"
				>
					{value}
				</a>
			) : (
				<span className="block truncate">{value}</span>
			);
		default: {
			const unknown: never = column.type;
			return unknown;
		}
	}
}
