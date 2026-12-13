import type { BodyElement } from "@duo-seen/core";
import { X } from "lucide-react";
import type { ReactNode } from "react";
import { m } from "../../shared/messages.ts";
import { BUTTON_GHOST, INPUT } from "../../shared/ui/classes.ts";
import { IconButton } from "../../shared/ui/icon-button.tsx";
import { isComponent } from "./body-draft.ts";

type Props = BodyElement["props"];

// A draft from raw JSON may hold props of the wrong type. Each reader falls back to empty, and
// `validateBody` reports the problem when the person saves.
function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
function text(value: unknown): string {
	return typeof value === "string" ? value : "";
}
function texts(value: unknown): string[] {
	return Array.isArray(value) ? value.map(text) : [];
}
/** The props with `name` set, or without it when `value` is empty. */
function withOptional(props: Props, name: string, value: string): Props {
	const rest = Object.fromEntries(Object.entries(props).filter(([key]) => key !== name));
	return value === "" ? rest : { ...rest, [name]: value };
}

function labeled(label: string, control: ReactNode): ReactNode {
	return (
		// biome-ignore lint/a11y/noLabelWithoutControl: the control comes in as `control`, inside the label.
		<label className="flex min-w-0 flex-1 flex-col gap-1">
			<span className="text-xs text-neutral-500">{label}</span>
			{control}
		</label>
	);
}

const TEXTAREA = `${INPUT} min-h-20`;

type BlockFieldsProps = { element: BodyElement; onChange(props: Props): void };

/** The inputs for the props of one body element. */
export function BlockFields({ element, onChange }: BlockFieldsProps) {
	const { type, props } = element;
	const set = (name: string, value: unknown) => onChange({ ...props, [name]: value });
	const input = (label: string, name: string) =>
		labeled(
			label,
			<input
				className={INPUT}
				value={text(props[name])}
				onChange={(event) => set(name, event.target.value)}
			/>,
		);
	const area = (label: string, name: string, mono = false) =>
		labeled(
			label,
			<textarea
				className={`${TEXTAREA} ${mono ? "font-mono text-[12px]" : ""}`}
				spellCheck={!mono}
				value={text(props[name])}
				onChange={(event) => set(name, event.target.value)}
			/>,
		);

	if (!isComponent(type))
		return <p className="text-[13px] text-red-700">{m.unknownComponent(type)}</p>;
	switch (type) {
		case "Stack":
			return labeled(
				m.fieldGap,
				<select
					className={INPUT}
					value={text(props.gap) || "md"}
					onChange={(event) => set("gap", event.target.value)}
				>
					<option value="sm">{m.gaps.sm}</option>
					<option value="md">{m.gaps.md}</option>
					<option value="lg">{m.gaps.lg}</option>
				</select>,
			);
		case "Section":
			return input(m.fieldTitle, "title");
		case "Heading":
			return (
				<div className="flex flex-wrap gap-2">
					{input(m.fieldText, "text")}
					<div className="w-28 shrink-0">
						{labeled(
							m.fieldLevel,
							<select
								className={INPUT}
								value={String(props.level ?? 2)}
								onChange={(event) => set("level", Number(event.target.value))}
							>
								{[1, 2, 3].map((level) => (
									<option key={level} value={level}>
										{m.headingLevel(level)}
									</option>
								))}
							</select>,
						)}
					</div>
				</div>
			);
		case "Text":
			return area(m.fieldText, "text");
		case "Markdown":
			return area(m.fieldText, "text", true);
		case "Code":
			return (
				<div className="flex flex-col gap-2">
					{labeled(
						m.fieldLanguage,
						<input
							className={INPUT}
							value={text(props.language)}
							onChange={(event) => onChange(withOptional(props, "language", event.target.value))}
						/>,
					)}
					{area(m.fieldCode, "code", true)}
				</div>
			);
		case "Link":
			return (
				<div className="flex flex-wrap gap-2">
					{input(m.fieldText, "text")}
					{input(m.fieldHref, "href")}
				</div>
			);
		case "Callout":
			return (
				<div className="flex flex-col gap-2">
					<div className="flex flex-wrap gap-2">
						<div className="w-28 shrink-0">
							{labeled(
								m.fieldTone,
								<select
									className={INPUT}
									value={text(props.tone) || "info"}
									onChange={(event) => set("tone", event.target.value)}
								>
									<option value="info">{m.tones.info}</option>
									<option value="success">{m.tones.success}</option>
									<option value="warning">{m.tones.warning}</option>
									<option value="danger">{m.tones.danger}</option>
								</select>,
							)}
						</div>
						{labeled(
							m.fieldTitle,
							<input
								className={INPUT}
								value={text(props.title)}
								onChange={(event) => onChange(withOptional(props, "title", event.target.value))}
							/>,
						)}
					</div>
					{area(m.fieldText, "text")}
				</div>
			);
		case "List":
			return (
				<div className="flex flex-col gap-2">
					{labeled(
						m.fieldItems,
						<textarea
							className={TEXTAREA}
							value={texts(props.items).join("\n")}
							// shortcut: an item cannot hold a line break here, use the JSON mode for one.
							onChange={(event) =>
								set("items", event.target.value === "" ? [] : event.target.value.split("\n"))
							}
						/>,
					)}
					<label className="flex items-center gap-2 text-sm">
						<input
							type="checkbox"
							checked={props.ordered === true}
							onChange={(event) => set("ordered", event.target.checked)}
						/>
						{m.fieldOrdered}
					</label>
				</div>
			);
		case "KeyValue": {
			const items = Array.isArray(props.items)
				? props.items.map((item) =>
						isRecord(item)
							? { key: text(item.key), value: text(item.value) }
							: { key: "", value: "" },
					)
				: [];
			return (
				<div className="flex flex-col gap-1">
					{items.map((item, index) => (
						// biome-ignore lint/suspicious/noArrayIndexKey: pairs have no identity of their own.
						<div key={index} className="flex items-center gap-1">
							<input
								aria-label={m.pairKey(index + 1)}
								className={`${INPUT} w-1/3`}
								value={item.key}
								onChange={(event) =>
									set("items", items.with(index, { ...item, key: event.target.value }))
								}
							/>
							<input
								aria-label={m.pairValue(index + 1)}
								className={INPUT}
								value={item.value}
								onChange={(event) =>
									set("items", items.with(index, { ...item, value: event.target.value }))
								}
							/>
							<IconButton
								label={m.removePair(index + 1)}
								onClick={() => set("items", items.toSpliced(index, 1))}
							>
								<X size={14} />
							</IconButton>
						</div>
					))}
					<button
						type="button"
						className={`${BUTTON_GHOST} self-start`}
						onClick={() => set("items", [...items, { key: "", value: "" }])}
					>
						{m.addPair}
					</button>
				</div>
			);
		}
		case "Table": {
			const columns = texts(props.columns);
			const rows = Array.isArray(props.rows) ? props.rows.map(texts) : [];
			const setTable = (nextColumns: string[], nextRows: string[][]) =>
				onChange({ ...props, columns: nextColumns, rows: nextRows });
			const setCell = (rowIndex: number, columnIndex: number, value: string) => {
				const row = rows[rowIndex] ?? [];
				const cells = Array.from(
					{ length: Math.max(row.length, columns.length) },
					(_, index) => row[index] ?? "",
				);
				setTable(columns, rows.with(rowIndex, cells.with(columnIndex, value)));
			};
			return (
				<div className="flex flex-col gap-1">
					<div className="overflow-x-auto">
						<table className="border-collapse">
							<thead>
								<tr>
									{columns.map((column, index) => (
										// biome-ignore lint/suspicious/noArrayIndexKey: columns have no identity of their own.
										<th key={index} className="p-0.5 font-normal">
											<div className="flex items-center gap-0.5">
												<input
													aria-label={m.tableColumn(index + 1)}
													className={`${INPUT} min-w-24 font-medium`}
													value={column}
													onChange={(event) =>
														setTable(columns.with(index, event.target.value), rows)
													}
												/>
												<IconButton
													label={m.removeTableColumn(index + 1)}
													disabled={columns.length <= 1}
													onClick={() =>
														setTable(
															columns.toSpliced(index, 1),
															rows.map((row) => row.toSpliced(index, 1)),
														)
													}
												>
													<X size={14} />
												</IconButton>
											</div>
										</th>
									))}
								</tr>
							</thead>
							<tbody>
								{rows.map((row, rowIndex) => (
									// biome-ignore lint/suspicious/noArrayIndexKey: rows have no identity of their own.
									<tr key={rowIndex}>
										{columns.map((_, columnIndex) => (
											// biome-ignore lint/suspicious/noArrayIndexKey: cells have no identity of their own.
											<td key={columnIndex} className="p-0.5">
												<input
													aria-label={m.tableCell(rowIndex + 1, columnIndex + 1)}
													className={`${INPUT} min-w-24`}
													value={row[columnIndex] ?? ""}
													onChange={(event) => setCell(rowIndex, columnIndex, event.target.value)}
												/>
											</td>
										))}
										<td className="p-0.5">
											<IconButton
												label={m.removeTableRow(rowIndex + 1)}
												onClick={() => setTable(columns, rows.toSpliced(rowIndex, 1))}
											>
												<X size={14} />
											</IconButton>
										</td>
									</tr>
								))}
							</tbody>
						</table>
					</div>
					<div className="flex gap-1">
						<button
							type="button"
							className={BUTTON_GHOST}
							onClick={() => setTable(columns, [...rows, columns.map(() => "")])}
						>
							{m.addTableRow}
						</button>
						<button
							type="button"
							className={BUTTON_GHOST}
							onClick={() =>
								setTable(
									[...columns, ""],
									rows.map((row) => [...row, ""]),
								)
							}
						>
							{m.addTableColumn}
						</button>
					</div>
				</div>
			);
		}
		case "Divider":
			return null;
		default: {
			const unknown: never = type;
			return unknown;
		}
	}
}
