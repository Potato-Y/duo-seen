import { findRow, findSheet, type RowId, rowLabel, type SheetId } from "@duo-seen/core";
import { ArrowLeft } from "lucide-react";
import { m } from "../../shared/messages.ts";
import { Link, workbookPath } from "../../shared/navigation.tsx";
import { FOCUS } from "../../shared/ui/classes.ts";
import { useWorkbookState } from "../workbook/index.ts";
import { BodySection } from "./body-section.tsx";
import { RowFields } from "./row-fields.tsx";

type RowPageProps = { sheetId: SheetId; rowId: RowId };

/** One row as a page in the middle of the workbook: its cells and its body in a reading column. */
export function RowPage({ sheetId, rowId }: RowPageProps) {
	const { workbook } = useWorkbookState();
	const sheet = findSheet(workbook, sheetId);
	const row = sheet === undefined ? undefined : findRow(sheet, rowId);

	return (
		<div className="relative min-h-0 flex-1 overflow-y-auto">
			<article className="mx-auto flex max-w-[860px] flex-col gap-4 px-6 py-6">
				<Link
					href={workbookPath(workbook.id)}
					className={`inline-flex items-center gap-1.5 self-start rounded-md text-sm text-neutral-600 hover:text-neutral-900 ${FOCUS}`}
				>
					<ArrowLeft size={14} />
					{m.backToTable}
				</Link>
				{sheet === undefined || row === undefined ? (
					<p className="text-neutral-500">{m.rowGone}</p>
				) : (
					<>
						<header>
							<p className="text-xs text-neutral-500">{sheet.name}</p>
							<h1 className="text-xl font-semibold break-words text-neutral-900">
								{rowLabel(sheet, row)}
							</h1>
						</header>
						<RowFields sheet={sheet} row={row} />
						<hr className="border-neutral-200" />
						<BodySection sheetId={sheetId} rowId={rowId} body={sheet.bodies[rowId]} />
					</>
				)}
			</article>
		</div>
	);
}
