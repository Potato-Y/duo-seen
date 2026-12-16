import type { ReactNode } from "react";
import { m } from "../../shared/messages.ts";

type SelectionBarProps = {
	count: number;
	/** A checkbox that checks every item, or none when all are checked. */
	all?: { readonly checked: boolean; readonly onChange: () => void };
	className?: string;
	/** The actions on the checked items. They show while any is checked. */
	children: ReactNode;
};

/** The bar above a list with checkboxes: how many items are checked, and what to do with them. */
export function SelectionBar({ count, all, className = "", children }: SelectionBarProps) {
	const Lead = all === undefined ? "p" : "label";
	return (
		<div
			className={`flex min-h-12 flex-wrap items-center gap-x-3 gap-y-2 bg-neutral-50 px-3 py-2 ${className}`}
		>
			<Lead className="flex flex-1 items-center gap-3 text-sm text-neutral-600">
				{all !== undefined && (
					<input
						type="checkbox"
						aria-label={m.selectAllEntries}
						className="size-4 accent-neutral-800"
						checked={all.checked}
						ref={(input) => {
							if (input !== null) input.indeterminate = count > 0 && !all.checked;
						}}
						onChange={all.onChange}
					/>
				)}
				{count === 0 ? m.selectAllEntries : m.selectedCount(count)}
			</Lead>
			{count > 0 && <div className="flex shrink-0 gap-2">{children}</div>}
		</div>
	);
}
