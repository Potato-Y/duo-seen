import type { WorkbookId } from "@duo-seen/core";
import { ChevronDown, ChevronRight, Pencil } from "lucide-react";
import { useRef } from "react";
import { m } from "../../shared/messages.ts";
import { BUTTON_GHOST, FOCUS } from "../../shared/ui/classes.ts";
import { IconButton } from "../../shared/ui/icon-button.tsx";
import { Markdown } from "../../shared/ui/markdown.tsx";
import { useStoredState } from "../../shared/use-stored-state.ts";

const MIN_HEIGHT = 40;
const MAX_HEIGHT = 1000;
const DEFAULT_HEIGHT = 256;
const KEY_STEP = 16;

type InfoViewProps = { workbookId: WorkbookId; text: string; onEdit(): void };

/**
 * The rendered info. The person folds it and drags its bottom edge. The height is an upper limit,
 * so a short text leaves no empty space. Both choices belong to this browser, not to the workbook.
 */
export function InfoView({ workbookId, text, onEdit }: InfoViewProps) {
	const [open, setOpen] = useStoredState(
		`duo-seen:info-open:${workbookId}`,
		(stored) => stored !== false,
	);
	const [height, setHeight] = useStoredState(`duo-seen:info-height:${workbookId}`, (stored) =>
		typeof stored === "number" ? stored : DEFAULT_HEIGHT,
	);
	const content = useRef<HTMLDivElement>(null);
	/** The pointer and the shown height when the drag started. */
	const drag = useRef<{ readonly y: number; readonly height: number } | null>(null);

	const resize = (next: number) => {
		const full = content.current?.scrollHeight ?? MAX_HEIGHT;
		setHeight(Math.round(Math.max(MIN_HEIGHT, Math.min(next, full, MAX_HEIGHT))));
	};
	const shownHeight = () => content.current?.offsetHeight ?? height;

	return (
		<section
			aria-label={m.info}
			className="group shrink-0 border-b border-neutral-200 text-neutral-700"
		>
			<div className="flex h-9 items-center justify-between px-2">
				<button
					type="button"
					aria-expanded={open}
					className={BUTTON_GHOST}
					onClick={() => setOpen(!open)}
				>
					{open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
					{m.info}
				</button>
				{open && (
					<IconButton
						label={m.editInfo}
						className="opacity-0 group-focus-within:opacity-100 group-hover:opacity-100"
						onClick={onEdit}
					>
						<Pencil size={14} />
					</IconButton>
				)}
			</div>
			{open && (
				<>
					<div
						ref={content}
						className="relative overflow-y-auto px-4 pb-1"
						style={{ maxHeight: `min(${height}px, 60dvh)` }}
					>
						<Markdown text={text} />
					</div>
					{/* biome-ignore lint/a11y/useSemanticElements: an <hr> cannot take the focus or hold the grip. */}
					<div
						role="separator"
						aria-orientation="horizontal"
						aria-label={m.resizeInfo}
						aria-valuemin={MIN_HEIGHT}
						aria-valuemax={MAX_HEIGHT}
						aria-valuenow={height}
						title={m.resizeInfo}
						tabIndex={0}
						className={`group/grip flex h-2.5 cursor-row-resize touch-none items-center justify-center ${FOCUS}`}
						onPointerDown={(event) => {
							if (event.button !== 0) return;
							event.currentTarget.setPointerCapture(event.pointerId);
							drag.current = { y: event.clientY, height: shownHeight() };
						}}
						onPointerMove={(event) => {
							if (drag.current === null) return;
							resize(drag.current.height + event.clientY - drag.current.y);
						}}
						onLostPointerCapture={() => {
							drag.current = null;
						}}
						onKeyDown={(event) => {
							if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
							event.preventDefault();
							resize(shownHeight() + (event.key === "ArrowDown" ? KEY_STEP : -KEY_STEP));
						}}
					>
						<span className="h-1 w-8 rounded-full bg-neutral-200 group-hover/grip:bg-neutral-400" />
					</div>
				</>
			)}
		</section>
	);
}
