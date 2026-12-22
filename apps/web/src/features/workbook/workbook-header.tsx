import type { Sheet } from "@duo-seen/core";
import {
	ArrowLeft,
	Copy,
	Download,
	FileArchive,
	FileCode,
	FileSpreadsheet,
	FileText,
	History,
	PanelLeft,
} from "lucide-react";
import { csvUrl, htmlUrl, xlsxUrl } from "../../shared/api.ts";
import { copyReference } from "../../shared/copy-reference.ts";
import { LOCALE, m } from "../../shared/messages.ts";
import { Link } from "../../shared/navigation.tsx";
import { BUTTON_GHOST, FOCUS } from "../../shared/ui/classes.ts";
import { IconButton } from "../../shared/ui/icon-button.tsx";
import { Menu, type MenuEntry } from "../../shared/ui/menu.tsx";
import { useWorkbookState } from "./workbook-context.tsx";
import { WorkbookTitle } from "./workbook-title.tsx";

const DOT = { connecting: "bg-amber-400", live: "bg-emerald-500", offline: "bg-red-500" } as const;

type WorkbookHeaderProps = {
	activeSheet: Sheet | undefined;
	timelineOpen: boolean;
	onToggleTimeline(): void;
	libraryOpen: boolean;
	onToggleLibrary(): void;
};

export function WorkbookHeader({
	activeSheet,
	timelineOpen,
	onToggleTimeline,
	libraryOpen,
	onToggleLibrary,
}: WorkbookHeaderProps) {
	const { workbook, connection } = useWorkbookState();
	const exports: MenuEntry[] = [
		{
			kind: "link",
			label: m.exportXlsx,
			icon: <FileSpreadsheet size={14} />,
			href: xlsxUrl(workbook.id),
		},
		{
			kind: "link",
			label: m.exportHtml,
			icon: <FileCode size={14} />,
			href: htmlUrl(workbook.id, "file", LOCALE),
		},
		{
			kind: "link",
			label: m.exportHtmlZip,
			icon: <FileArchive size={14} />,
			href: htmlUrl(workbook.id, "zip", LOCALE),
		},
		...(activeSheet === undefined
			? []
			: [
					{
						kind: "link" as const,
						label: m.exportCsv(activeSheet.name),
						icon: <FileText size={14} />,
						href: csvUrl(workbook.id, activeSheet.id),
					},
				]),
	];
	return (
		<header className="flex h-12 shrink-0 items-center gap-2 border-b border-neutral-200 px-3">
			<IconButton
				label={m.toggleLibrary}
				aria-pressed={libraryOpen}
				className={libraryOpen ? "bg-neutral-100 text-neutral-900" : ""}
				onClick={onToggleLibrary}
			>
				<PanelLeft size={16} />
			</IconButton>
			<Link
				href="/"
				aria-label={m.backToList}
				title={m.backToList}
				className={`inline-flex size-7 items-center justify-center rounded-md text-neutral-500 hover:bg-neutral-100 ${FOCUS}`}
			>
				<ArrowLeft size={16} />
			</Link>
			<WorkbookTitle />
			<span
				className="ml-1 inline-flex shrink-0 items-center gap-1.5 text-xs text-neutral-500"
				role="status"
			>
				<span className={`size-2 rounded-full ${DOT[connection]}`} aria-hidden />
				{m.connection[connection]}
			</span>
			<div className="ml-auto flex items-center gap-1">
				<button
					type="button"
					className={BUTTON_GHOST}
					title={m.copyForAgentHint}
					onClick={() => void copyReference(workbook.id)}
				>
					<Copy size={14} />
					{m.copyForAgent}
				</button>
				<Menu
					align="end"
					entries={exports}
					trigger={
						<button type="button" className={BUTTON_GHOST}>
							<Download size={14} />
							{m.export}
						</button>
					}
				/>
				<button
					type="button"
					className={`${BUTTON_GHOST} ${timelineOpen ? "bg-neutral-100 text-neutral-900" : ""}`}
					aria-pressed={timelineOpen}
					title={m.toggleTimeline}
					onClick={onToggleTimeline}
				>
					<History size={14} />
					{m.timeline}
				</button>
			</div>
		</header>
	);
}
