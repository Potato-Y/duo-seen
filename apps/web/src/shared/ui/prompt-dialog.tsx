import { useId, useState } from "react";
import { m } from "../messages.ts";
import { BUTTON, BUTTON_PRIMARY, INPUT } from "./classes.ts";
import { Modal } from "./modal.tsx";

type PromptDialogProps = {
	open: boolean;
	onOpenChange(open: boolean): void;
	title: string;
	label: string;
	initial: string;
	/** Why the trimmed value cannot be submitted, shown under the field, or `null` when it can. */
	problem?: (value: string) => string | null;
	onSubmit(value: string): void;
};

/** A dialog that asks for one line of text, such as a new name. */
export function PromptDialog({
	open,
	onOpenChange,
	title,
	label,
	initial,
	problem,
	onSubmit,
}: PromptDialogProps) {
	const [value, setValue] = useState(initial);
	const [wasOpen, setWasOpen] = useState(open);
	const id = useId();
	const trimmed = value.trim();
	// An empty field only disables the button. It is not an error until the person types.
	const error = trimmed === "" ? null : (problem?.(trimmed) ?? null);
	// Start from `initial` each time the dialog opens.
	if (open !== wasOpen) {
		setWasOpen(open);
		if (open) setValue(initial);
	}
	return (
		<Modal open={open} onOpenChange={onOpenChange} title={title}>
			<form
				onSubmit={(event) => {
					event.preventDefault();
					if (trimmed === "" || error !== null) return;
					onSubmit(trimmed);
					onOpenChange(false);
				}}
			>
				<label htmlFor={id} className="mb-1 block text-xs font-medium text-neutral-500">
					{label}
				</label>
				<input
					id={id}
					className={INPUT}
					value={value}
					aria-invalid={error !== null}
					aria-describedby={error === null ? undefined : `${id}-problem`}
					onChange={(event) => setValue(event.target.value)}
					onFocus={(event) => event.target.select()}
				/>
				{error !== null && (
					<p id={`${id}-problem`} className="mt-1.5 text-xs text-red-600">
						{error}
					</p>
				)}
				<div className="mt-5 flex justify-end gap-2">
					<button type="button" className={BUTTON} onClick={() => onOpenChange(false)}>
						{m.cancel}
					</button>
					<button
						type="submit"
						className={BUTTON_PRIMARY}
						disabled={trimmed === "" || error !== null}
					>
						{m.save}
					</button>
				</div>
			</form>
		</Modal>
	);
}
