import { useEffect, useId, useRef, useState } from "react";

type NameBoxProps = {
	/** The accessible name of the input. */
	label: string;
	initial: string;
	maxLength?: number;
	/** Why the trimmed name cannot be sent, shown under the box, or `null` when it can. */
	problem?: (name: string) => string | null;
	/** Sends the trimmed name. Resolves whether it is done: the box stays open with its text when not. */
	onCommit(name: string): Promise<boolean>;
	onCancel(): void;
};

/**
 * A name typed in place of a name, in the library tree or a sheet tab. Enter saves, Escape cancels. Leaving the box saves a
 * name that can be sent and cancels any other. An empty name cancels.
 */
export function NameBox({ label, initial, maxLength, problem, onCommit, onCancel }: NameBoxProps) {
	const [value, setValue] = useState(initial);
	const [busy, setBusy] = useState(false);
	const input = useRef<HTMLInputElement>(null);
	// Set once the box saves or cancels, so that a blur from its removal does neither a second time.
	const settled = useRef(false);
	const id = useId();
	const name = value.trim();
	const error = name === "" ? null : (problem?.(name) ?? null);

	useEffect(() => {
		input.current?.focus();
		input.current?.select();
	}, []);
	// A request that failed leaves the box open. Disabled, it may have lost the focus.
	useEffect(() => {
		if (!busy) input.current?.focus();
	}, [busy]);

	const cancel = () => {
		settled.current = true;
		onCancel();
	};
	const commit = async () => {
		if (name === "") return cancel();
		settled.current = true;
		setBusy(true);
		if (await onCommit(name)) return;
		settled.current = false;
		setBusy(false);
	};

	return (
		<div className="min-w-0 flex-1">
			<input
				ref={input}
				aria-label={label}
				aria-invalid={error !== null}
				aria-describedby={error === null ? undefined : `${id}-problem`}
				className="h-6 w-full rounded border border-blue-500 bg-white px-1 text-sm text-neutral-900 outline-none ring-2 ring-blue-200 disabled:opacity-60"
				value={value}
				maxLength={maxLength}
				disabled={busy}
				onChange={(event) => setValue(event.target.value)}
				onKeyDown={(event) => {
					event.stopPropagation();
					if (event.key === "Escape") cancel();
					// Enter that ends a Korean syllable still being composed is not a save.
					if (event.key !== "Enter" || event.nativeEvent.isComposing || event.keyCode === 229)
						return;
					if (error === null) void commit();
				}}
				onBlur={() => {
					if (settled.current) return;
					if (name !== "" && error === null) void commit();
					else cancel();
				}}
			/>
			{error !== null && (
				<p id={`${id}-problem`} role="alert" className="mt-0.5 text-xs text-red-600">
					{error}
				</p>
			)}
		</div>
	);
}
