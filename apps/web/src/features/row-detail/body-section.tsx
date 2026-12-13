import {
	type Body,
	DomainError,
	deepEqual,
	type RowId,
	type SheetId,
	validateBody,
} from "@duo-seen/core";
import { Pencil, Trash2 } from "lucide-react";
import { useId, useState } from "react";
import { m } from "../../shared/messages.ts";
import { BUTTON, BUTTON_GHOST, BUTTON_PRIMARY, FOCUS, INPUT } from "../../shared/ui/classes.ts";
import { ConfirmDialog } from "../../shared/ui/confirm-dialog.tsx";
import { useWrite } from "../workbook/index.ts";
import { BodyBlock } from "./body-block.tsx";
import { blockTree, emptyBody, isBodyShape } from "./body-draft.ts";
import { BodyErrorBoundary } from "./body-error-boundary.tsx";
import { BodyRenderer } from "./body-renderer.tsx";

/** One draft, shown in the block editor or as raw JSON text. */
type Draft =
	| { readonly mode: "editor"; readonly body: Body }
	| { readonly mode: "raw"; readonly text: string };

const MODE = `rounded px-2.5 py-1 text-sm text-neutral-600 aria-pressed:bg-white aria-pressed:text-neutral-900 aria-pressed:shadow-sm ${FOCUS}`;

type BodySectionProps = { sheetId: SheetId; rowId: RowId; body: Body | undefined };

/** The body of a row: rendered, edited in blocks or as JSON, or removed. */
export function BodySection({ sheetId, rowId, body }: BodySectionProps) {
	const write = useWrite();
	const [draft, setDraft] = useState<Draft | null>(null);
	// The stored body when the draft was opened, to notice a change by someone else.
	const [base, setBase] = useState<Body | undefined>(undefined);
	const [error, setError] = useState<string | null>(null);
	const [removing, setRemoving] = useState(false);
	const errorId = useId();

	const edit = () => {
		setDraft({ mode: "editor", body: body ?? emptyBody() });
		setBase(body);
		setError(null);
	};

	const editBlocks = (change: (draft: Body) => Body) => {
		setDraft((current) =>
			current?.mode === "editor" ? { mode: "editor", body: change(current.body) } : current,
		);
		setError(null);
	};

	/** The draft's JSON as a value, or `undefined` after showing why it does not parse. */
	const parseRaw = (text: string): { value: unknown } | undefined => {
		try {
			return { value: JSON.parse(text) };
		} catch (caught) {
			if (caught instanceof SyntaxError) {
				setError(m.invalidJson(caught.message));
				return undefined;
			}
			throw caught;
		}
	};

	const showMode = (mode: Draft["mode"]) => {
		if (draft === null || draft.mode === mode) return;
		if (draft.mode === "editor") {
			setDraft({ mode: "raw", text: JSON.stringify(draft.body, null, 2) });
			setError(null);
			return;
		}
		const parsed = parseRaw(draft.text);
		if (parsed === undefined) return;
		if (!isBodyShape(parsed.value)) return setError(m.notABody);
		setDraft({ mode: "editor", body: parsed.value });
		setError(null);
	};

	const save = async (current: Draft) => {
		const parsed = current.mode === "raw" ? parseRaw(current.text) : { value: current.body };
		if (parsed === undefined) return;
		let checked: Body;
		try {
			checked = validateBody(parsed.value);
		} catch (caught) {
			if (caught instanceof DomainError) return setError(caught.message);
			throw caught;
		}
		const change = await write([{ op: "body.set", sheetId, rowId, body: checked }]);
		if (change !== undefined) setDraft(null);
	};

	const tree = draft?.mode === "editor" ? blockTree(draft.body) : undefined;

	return (
		<section className="flex flex-col gap-2">
			<div className="flex items-center gap-1">
				<h3 className="mr-auto text-xs font-semibold tracking-wide text-neutral-500 uppercase">
					{m.body}
				</h3>
				{draft === null && (
					<button type="button" className={BUTTON_GHOST} onClick={edit}>
						<Pencil size={14} />
						{body === undefined ? m.addBody : m.editBody}
					</button>
				)}
				{draft === null && body !== undefined && (
					<button type="button" className={BUTTON_GHOST} onClick={() => setRemoving(true)}>
						<Trash2 size={14} />
						{m.removeBody}
					</button>
				)}
			</div>

			{draft !== null ? (
				<div className="flex flex-col gap-2">
					<fieldset className="flex min-w-0 gap-0.5 self-start rounded-md bg-neutral-100 p-0.5">
						<legend className="sr-only">{m.bodyEditMode}</legend>
						{(["editor", "raw"] as const).map((mode) => (
							<button
								key={mode}
								type="button"
								aria-pressed={draft.mode === mode}
								className={MODE}
								onClick={() => showMode(mode)}
							>
								{mode === "editor" ? m.bodyEditor : m.bodyRaw}
							</button>
						))}
					</fieldset>
					{!deepEqual(body, base) && (
						<p
							role="status"
							className="rounded-md bg-amber-50 px-2 py-1.5 text-[13px] text-amber-900"
						>
							{m.bodyChanged}
						</p>
					)}
					{draft.mode === "raw" ? (
						<textarea
							aria-label={m.bodyJsonLabel}
							aria-invalid={error !== null}
							aria-describedby={error === null ? undefined : errorId}
							spellCheck={false}
							className={`${INPUT} min-h-72 font-mono text-[12px] leading-5`}
							value={draft.text}
							onChange={(event) => {
								setDraft({ mode: "raw", text: event.target.value });
								setError(null);
							}}
						/>
					) : (
						tree !== undefined && <BodyBlock node={tree} isRoot onEdit={editBlocks} />
					)}
					{error !== null && (
						<p
							id={errorId}
							role="alert"
							className="rounded-md bg-red-50 px-2 py-1.5 text-[13px] text-red-700"
						>
							{error}
						</p>
					)}
					<div className="flex justify-end gap-2">
						<button type="button" className={BUTTON} onClick={() => setDraft(null)}>
							{m.cancel}
						</button>
						<button type="button" className={BUTTON_PRIMARY} onClick={() => void save(draft)}>
							{m.save}
						</button>
					</div>
				</div>
			) : body === undefined ? (
				<p className="text-neutral-400">{m.noBody}</p>
			) : (
				<BodyErrorBoundary
					key={JSON.stringify(body)}
					fallback={<p className="rounded-md bg-red-50 px-2 py-1.5 text-red-700">{m.bodyFailed}</p>}
				>
					<BodyRenderer body={body} />
				</BodyErrorBoundary>
			)}

			<ConfirmDialog
				open={removing}
				onOpenChange={setRemoving}
				title={m.removeBodyTitle}
				description={m.removeBodyBody}
				confirmLabel={m.removeBody}
				danger
				onConfirm={() => void write([{ op: "body.set", sheetId, rowId, body: null }])}
			/>
		</section>
	);
}
