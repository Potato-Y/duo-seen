import {
	folderName,
	folderNameProblem,
	isInFolder,
	MAX_TITLE_LENGTH,
	parentFolder,
	ROOT_FOLDER,
	type WorkbookId,
} from "@duo-seen/core";
import {
	ChevronRight,
	Ellipsis,
	FilePlus,
	FileSpreadsheet,
	Folder,
	FolderInput,
	FolderOpen,
	FolderPlus,
	Pencil,
	Trash2,
} from "lucide-react";
import { type DragEvent, type ReactNode, useEffect, useMemo, useState } from "react";
import {
	createFolder,
	createWorkbook,
	deleteFolder,
	deleteWorkbook,
	errorMessage,
	moveFolder,
	moveWorkbook,
	postChanges,
	type WorkbookSummary,
} from "../../shared/api.ts";
import { m } from "../../shared/messages.ts";
import { Link, navigate, workbookPath } from "../../shared/navigation.tsx";
import { showToast } from "../../shared/toast.ts";
import { BUTTON, BUTTON_GHOST, FOCUS } from "../../shared/ui/classes.ts";
import { ConfirmDialog } from "../../shared/ui/confirm-dialog.tsx";
import { IconButton } from "../../shared/ui/icon-button.tsx";
import { Menu } from "../../shared/ui/menu.tsx";
import { NameBox } from "../../shared/ui/name-box.tsx";
import { useStoredState } from "../../shared/use-stored-state.ts";
import {
	buildTree,
	filterTree,
	folderToMove,
	freeFolderName,
	moveTargets,
	type TreeNode,
	workbookToMove,
} from "./build-tree.ts";
import { reloadLibrary, useLibrary } from "./library-store.ts";
import { MoveDialog } from "./move-dialog.tsx";
import { deleteTargets, pruneSelection, toggled, useRunEach } from "./selection.ts";
import { SelectionBar } from "./selection-bar.tsx";

type Movable =
	| { readonly kind: "folder"; readonly path: string }
	| { readonly kind: "workbook"; readonly workbook: WorkbookSummary };

/** The one name in the tree that is a text box: a new item's draft row, or a rename. */
type Editing =
	| { readonly kind: "new-workbook"; readonly folder: string }
	| { readonly kind: "new-folder"; readonly parent: string }
	| { readonly kind: "rename-workbook"; readonly id: WorkbookId }
	| { readonly kind: "rename-folder"; readonly path: string };

type Draft = Extract<Editing, { kind: "new-workbook" | "new-folder" }>;

function draftFolder(draft: Draft): string {
	return draft.kind === "new-workbook" ? draft.folder : draft.parent;
}

type Dialog =
	| { readonly kind: "move"; readonly item: Movable }
	| { readonly kind: "delete"; readonly workbook: WorkbookSummary }
	/** `count` workbooks in the folder, at any depth, go to the trash with it. */
	| { readonly kind: "delete-folder"; readonly path: string; readonly count: number }
	/** `count` checked items, sent as `items`, take `trashed` workbooks to the trash. */
	| {
			readonly kind: "delete-checked";
			readonly items: readonly Movable[];
			readonly count: number;
			readonly trashed: number;
	  };

const OPEN_FOLDERS_KEY = "duo-seen:open-folders";
/** Our own drag data types, so that a drag of a file or of text is not taken for a workbook or a folder. */
const WORKBOOK_DRAG_TYPE = "application/x-duo-seen-workbook";
const FOLDER_DRAG_TYPE = "application/x-duo-seen-folder";

function parseOpen(stored: unknown): readonly string[] {
	return Array.isArray(stored) ? stored.filter((path) => typeof path === "string") : [];
}

function childPath(parent: string, name: string): string {
	return parent === ROOT_FOLDER ? name : `${parent}/${name}`;
}

function folderProblem(name: string): string | null {
	const problem = folderNameProblem(name);
	return problem === null ? null : m.folderNameProblems[problem];
}

const indent = (depth: number) => ({ paddingLeft: `${4 + depth * 14}px` });

/** Runs one action of this page, shows its error, and loads the listing again either way. */
async function run(action: () => Promise<unknown>): Promise<boolean> {
	let done = true;
	try {
		await action();
	} catch (error) {
		showToast(errorMessage(error));
		done = false;
	}
	await reloadLibrary();
	return done;
}

const ROW = "group flex items-center gap-0.5 rounded-md pr-0.5 text-sm";
const DROP_MARK = "bg-blue-100 text-blue-900 ring-2 ring-inset ring-blue-400";
// The mark of the top level lies over the rows. As a background of the tree it was under them,
// and a row with a background of its own, such as the open workbook, cut the ring.
const ROOT_DROP_MARK =
	"after:pointer-events-none after:absolute after:inset-0 after:rounded-md after:bg-blue-500/10 after:ring-2 after:ring-inset after:ring-blue-400";
const CHECKBOX = "ml-1 size-4 shrink-0 accent-neutral-800";
const ROW_MENU =
	"size-6 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100";

type LibraryTreeProps = {
	currentId?: WorkbookId;
	/** Drawn at the left of the row of the create buttons. */
	heading?: ReactNode;
	/** Shows only what matches it, as `filterTree` says. */
	query?: string;
	/** Empties the query, so that a draft row is not filtered out. */
	onClearQuery?: () => void;
	/**
	 * Adds an edit button. While editing, each workbook and folder has a checkbox, and the checked
	 * ones have a bar to delete them.
	 */
	selectable?: boolean;
};

/** The folders and workbooks of the library, on the home page and beside an open workbook. */
export function LibraryTree({
	currentId,
	heading,
	query = "",
	onClearQuery,
	selectable = false,
}: LibraryTreeProps) {
	const library = useLibrary();
	const tree = useMemo(() => (library === null ? null : buildTree(library)), [library]);
	const shown = useMemo(() => (tree === null ? null : filterTree(tree, query)), [tree, query]);
	const searching = query.trim() !== "";
	const [openFolders, setOpenFolders] = useStoredState(OPEN_FOLDERS_KEY, parseOpen);
	const [dialog, setDialog] = useState<Dialog | null>(null);
	const [editing, setEditing] = useState<Editing | null>(null);
	/** The workbook or the folder that this tree drags, and the folder under the pointer that takes the drop. */
	const [dragging, setDragging] = useState<Movable | null>(null);
	const [over, setOver] = useState<string | null>(null);
	const currentFolder = library?.workbooks.find((workbook) => workbook.id === currentId)?.folder;
	const [selecting, setSelecting] = useState(false);
	const [checkedFolders, setCheckedFolders] = useState<ReadonlySet<string>>(new Set());
	const [checkedWorkbooks, setCheckedWorkbooks] = useState<ReadonlySet<WorkbookId>>(new Set());
	const { running, runEach } = useRunEach(reloadLibrary);
	useEffect(() => {
		if (library === null) return;
		setCheckedFolders((now) => pruneSelection(now, library.folders));
		setCheckedWorkbooks((now) =>
			pruneSelection(
				now,
				library.workbooks.map((workbook) => workbook.id),
			),
		);
	}, [library]);
	const toggleSelecting = () => {
		setSelecting(!selecting);
		setCheckedFolders(new Set());
		setCheckedWorkbooks(new Set());
	};
	/** The checkbox at the start of a row, while the person edits the tree. */
	const checkbox = (label: string, checked: boolean, onChange: (on: boolean) => void) =>
		selecting && (
			<input
				type="checkbox"
				aria-label={label}
				className={CHECKBOX}
				checked={checked}
				onChange={(event) => onChange(event.target.checked)}
			/>
		);

	// The folders above the current workbook are always open, and so is every folder of a search.
	const isOpen = (path: string) =>
		searching ||
		openFolders.includes(path) ||
		(currentFolder !== undefined && isInFolder(currentFolder, path));
	const expand = (path: string) => {
		if (path !== ROOT_FOLDER && !openFolders.includes(path)) setOpenFolders([...openFolders, path]);
	};
	const toggle = (path: string) =>
		setOpenFolders(
			openFolders.includes(path)
				? openFolders.filter((open) => open !== path)
				: [...openFolders, path],
		);
	/** Keeps a moved folder, and the folders inside it, open where they were open. */
	const followMove = (from: string, to: string, into: string) =>
		setOpenFolders([
			...openFolders.map((path) => (isInFolder(path, from) ? to + path.slice(from.length) : path)),
			...(into === ROOT_FOLDER || openFolders.includes(into) ? [] : [into]),
		]);

	// A closed folder opens when a dragged item is held over it for a moment.
	const closedOver = over !== null && over !== ROOT_FOLDER && !isOpen(over) ? over : null;
	useEffect(() => {
		if (closedOver === null) return;
		const timer = setTimeout(() => setOpenFolders([...openFolders, closedOver]), 600);
		return () => clearTimeout(timer);
	}, [closedOver, openFolders, setOpenFolders]);

	const startDraft = (draft: Draft) => {
		// A click on a create button saves the open draft first. The same button does not reopen it.
		const open =
			editing?.kind === "new-workbook" || editing?.kind === "new-folder" ? editing : null;
		if (open?.kind === draft.kind && draftFolder(open) === draftFolder(draft)) return;
		onClearQuery?.();
		expand(draftFolder(draft));
		setEditing(draft);
	};

	/** Sends the name typed in the box of `edit`. Resolves whether the box is done. */
	const send = async (edit: Editing, name: string): Promise<boolean> => {
		switch (edit.kind) {
			case "new-workbook": {
				let id: WorkbookId | undefined;
				const done = await run(async () => {
					const folder = edit.folder === ROOT_FOLDER ? undefined : edit.folder;
					id = (await createWorkbook(name, folder)).id;
				});
				if (done && id !== undefined) navigate(workbookPath(id));
				return done;
			}
			case "new-folder":
				return run(() => createFolder(childPath(edit.parent, name)));
			case "rename-workbook": {
				const title = library?.workbooks.find((workbook) => workbook.id === edit.id)?.title;
				if (name === title) return true;
				return run(() => postChanges(edit.id, [{ op: "workbook.update", title: name }]));
			}
			case "rename-folder": {
				if (name === folderName(edit.path)) return true;
				const parent = parentFolder(edit.path);
				const to = childPath(parent, name);
				const done = await run(() => moveFolder(edit.path, to));
				if (done) followMove(edit.path, to, parent);
				return done;
			}
			default: {
				const unknown: never = edit;
				return unknown;
			}
		}
	};
	/** The text box of `edit`, in a row with the icons `lead`, indented by `depth`. */
	const nameRow = (
		edit: Editing,
		depth: number,
		lead: ReactNode,
		label: string,
		initial: string,
	) => (
		<div className={`${ROW} text-neutral-700`}>
			{selecting && <span className={CHECKBOX} aria-hidden />}
			<div className="flex min-w-0 flex-1 items-start gap-1.5 py-0.5 pr-1" style={indent(depth)}>
				<span className="flex h-6 shrink-0 items-center gap-1.5">{lead}</span>
				<NameBox
					label={label}
					initial={initial}
					{...(edit.kind === "new-workbook" || edit.kind === "rename-workbook"
						? { maxLength: MAX_TITLE_LENGTH }
						: { problem: folderProblem })}
					onCommit={async (name) => {
						const done = await send(edit, name);
						// Another box may have opened while this one was saving.
						if (done) setEditing((now) => (now === edit ? null : now));
						return done;
					}}
					onCancel={() => setEditing((now) => (now === edit ? null : now))}
				/>
			</div>
		</div>
	);
	const workbookIcon = (current = false) => (
		<>
			<span className="w-3.5 shrink-0" aria-hidden />
			<FileSpreadsheet
				size={14}
				className={`shrink-0 ${current ? "text-blue-600" : "text-neutral-400"}`}
				aria-hidden
			/>
		</>
	);
	const folderIcon = (open: boolean) => (
		<>
			<ChevronRight
				size={14}
				className={`shrink-0 text-neutral-400 transition-transform ${open ? "rotate-90" : ""}`}
				aria-hidden
			/>
			{open ? (
				<FolderOpen size={14} className="shrink-0 text-neutral-500" aria-hidden />
			) : (
				<Folder size={14} className="shrink-0 text-neutral-500" aria-hidden />
			)}
		</>
	);
	/** The draft row of a new item in `folder`, which shows as its first child. */
	const draftIn = (folder: string, depth: number): ReactNode => {
		if (editing?.kind === "new-workbook" && editing.folder === folder) {
			return (
				<li key="draft-workbook">
					{nameRow(editing, depth, workbookIcon(), m.newWorkbookTitle, m.defaultWorkbookTitle)}
				</li>
			);
		}
		if (editing?.kind === "new-folder" && editing.parent === folder) {
			const name =
				tree === null ? m.defaultFolderName : freeFolderName(tree, folder, m.defaultFolderName);
			return (
				<li key="draft-folder">
					{nameRow(editing, depth, folderIcon(false), m.newFolderTitle, name)}
				</li>
			);
		}
		return null;
	};

	const moveTo = (item: Movable, folder: string) => {
		if (item.kind === "workbook") {
			void run(() => moveWorkbook(item.workbook.id, folder)).then((done) => done && expand(folder));
			return;
		}
		const to = childPath(folder, folderName(item.path));
		void run(() => moveFolder(item.path, to)).then(
			(done) => done && followMove(item.path, to, folder),
		);
	};

	const carriesItem = (event: DragEvent) =>
		event.dataTransfer.types.includes(WORKBOOK_DRAG_TYPE) ||
		event.dataTransfer.types.includes(FOLDER_DRAG_TYPE);
	/** Whether a drop of this tree's own drag on `folder` would move nothing. */
	const staysIn = (folder: string) =>
		dragging !== null &&
		(dragging.kind === "workbook"
			? dragging.workbook.folder === folder
			: folderToMove(dragging.path, folder) === null);
	/** Makes an element take a dropped workbook or folder into `folder`. The innermost folder wins. */
	const dropInto = (folder: string) => ({
		onDragOver: (event: DragEvent) => {
			if (!carriesItem(event)) return;
			event.stopPropagation();
			if (staysIn(folder)) {
				setOver(null);
				return;
			}
			event.preventDefault();
			event.dataTransfer.dropEffect = "move";
			setOver(folder);
		},
		onDrop: (event: DragEvent) => {
			if (!carriesItem(event)) return;
			event.preventDefault();
			event.stopPropagation();
			setOver(null);
			const path = folderToMove(event.dataTransfer.getData(FOLDER_DRAG_TYPE), folder);
			if (path !== null) {
				moveTo({ kind: "folder", path }, folder);
				return;
			}
			const id = event.dataTransfer.getData(WORKBOOK_DRAG_TYPE);
			const workbook = library === null ? null : workbookToMove(library.workbooks, id, folder);
			if (workbook !== null) moveTo({ kind: "workbook", workbook }, folder);
		},
	});
	const endDrag = () => {
		setDragging(null);
		setOver(null);
	};

	const renderNodes = (nodes: readonly TreeNode[], depth: number): ReactNode =>
		nodes.map((node) => {
			if (node.kind === "workbook") {
				const { workbook } = node;
				const current = workbook.id === currentId;
				if (editing?.kind === "rename-workbook" && editing.id === workbook.id) {
					return (
						<li key={workbook.id}>
							{nameRow(
								editing,
								depth,
								workbookIcon(current),
								m.renameWorkbookLabel(workbook.title),
								workbook.title,
							)}
						</li>
					);
				}
				return (
					<li key={workbook.id}>
						<div
							className={`${ROW} ${current ? "bg-blue-50 font-medium text-blue-900" : "text-neutral-700 hover:bg-neutral-100"}`}
						>
							{checkbox(m.selectWorkbook(workbook.title), checkedWorkbooks.has(workbook.id), (on) =>
								setCheckedWorkbooks((now) => toggled(now, workbook.id, on)),
							)}
							<Link
								href={workbookPath(workbook.id)}
								aria-current={current ? "page" : undefined}
								draggable
								onDragStart={(event) => {
									event.dataTransfer.setData(WORKBOOK_DRAG_TYPE, workbook.id);
									event.dataTransfer.effectAllowed = "move";
									setDragging({ kind: "workbook", workbook });
								}}
								onDragEnd={endDrag}
								className={`flex min-w-0 flex-1 items-center gap-1.5 rounded-md py-1 pr-1 ${FOCUS}`}
								style={indent(depth)}
							>
								{workbookIcon(current)}
								<span className="truncate">{workbook.title}</span>
							</Link>
							<Menu
								align="end"
								entries={[
									{
										kind: "item",
										label: m.rename,
										icon: <Pencil size={14} />,
										onSelect: () => setEditing({ kind: "rename-workbook", id: workbook.id }),
									},
									{
										kind: "item",
										label: m.moveTo,
										icon: <FolderInput size={14} />,
										onSelect: () =>
											setDialog({ kind: "move", item: { kind: "workbook", workbook } }),
									},
									{
										kind: "item",
										label: m.delete,
										icon: <Trash2 size={14} />,
										danger: true,
										onSelect: () => setDialog({ kind: "delete", workbook }),
									},
								]}
								trigger={
									<IconButton label={m.workbookOptions(workbook.title)} className={ROW_MENU}>
										<Ellipsis size={14} />
									</IconButton>
								}
							/>
						</div>
					</li>
				);
			}
			const open = isOpen(node.path);
			const draft = open ? draftIn(node.path, depth + 1) : null;
			return (
				<li key={node.path} {...dropInto(node.path)}>
					{editing?.kind === "rename-folder" && editing.path === node.path ? (
						nameRow(editing, depth, folderIcon(open), m.renameFolderLabel(node.name), node.name)
					) : (
						<div
							className={`${ROW} ${over === node.path ? DROP_MARK : "text-neutral-700 hover:bg-neutral-100"}`}
						>
							{checkbox(m.selectFolder(node.name), checkedFolders.has(node.path), (on) =>
								setCheckedFolders((now) => toggled(now, node.path, on)),
							)}
							<button
								type="button"
								aria-expanded={open}
								draggable
								onDragStart={(event) => {
									event.dataTransfer.setData(FOLDER_DRAG_TYPE, node.path);
									event.dataTransfer.effectAllowed = "move";
									setDragging({ kind: "folder", path: node.path });
								}}
								onDragEnd={endDrag}
								className={`flex min-w-0 flex-1 items-center gap-1.5 rounded-md py-1 pr-1 text-left ${FOCUS}`}
								style={indent(depth)}
								onClick={() => toggle(node.path)}
							>
								{folderIcon(open)}
								<span className="truncate">{node.name}</span>
							</button>
							<Menu
								align="end"
								entries={[
									{
										kind: "item",
										label: m.newWorkbookHere,
										icon: <FilePlus size={14} />,
										onSelect: () => startDraft({ kind: "new-workbook", folder: node.path }),
									},
									{
										kind: "item",
										label: m.newFolderInside,
										icon: <FolderPlus size={14} />,
										onSelect: () => startDraft({ kind: "new-folder", parent: node.path }),
									},
									{
										kind: "item",
										label: m.rename,
										icon: <Pencil size={14} />,
										onSelect: () => setEditing({ kind: "rename-folder", path: node.path }),
									},
									{
										kind: "item",
										label: m.moveTo,
										icon: <FolderInput size={14} />,
										onSelect: () =>
											setDialog({ kind: "move", item: { kind: "folder", path: node.path } }),
									},
									{
										kind: "item",
										label: m.deleteFolder,
										icon: <Trash2 size={14} />,
										danger: true,
										onSelect: () => {
											const count =
												library?.workbooks.filter((workbook) =>
													isInFolder(workbook.folder, node.path),
												).length ?? 0;
											// An empty folder loses nothing, so it goes without a question.
											if (count === 0) void run(() => deleteFolder(node.path));
											else setDialog({ kind: "delete-folder", path: node.path, count });
										},
									},
								]}
								trigger={
									<IconButton label={m.folderOptions(node.name)} className={ROW_MENU}>
										<Ellipsis size={14} />
									</IconButton>
								}
							/>
						</div>
					)}
					{open &&
						(node.children.length === 0 && draft === null ? (
							!searching && (
								<p
									className="py-1 text-xs text-neutral-400"
									// A row's checkbox takes 22px: its margin, its width, and the gap after it.
									style={{ paddingLeft: `${4 + (depth + 1) * 14 + 34 + (selecting ? 22 : 0)}px` }}
								>
									{m.emptyFolder}
								</p>
							)
						) : (
							<ul>
								{draft}
								{renderNodes(node.children, depth + 1)}
							</ul>
						))}
				</li>
			);
		});

	const moving = dialog?.kind === "move" ? dialog.item : null;
	const deleting = dialog?.kind === "delete" ? dialog.workbook : null;
	const deletingFolder = dialog?.kind === "delete-folder" ? dialog : null;
	const deletingChecked = dialog?.kind === "delete-checked" ? dialog : null;
	const checkedCount = checkedFolders.size + checkedWorkbooks.size;
	const askDeleteChecked = () => {
		if (library === null) return;
		const targets = deleteTargets(library, checkedFolders, checkedWorkbooks);
		setDialog({
			kind: "delete-checked",
			items: [
				...targets.folders.map((path): Movable => ({ kind: "folder", path })),
				...targets.workbooks.map((workbook): Movable => ({ kind: "workbook", workbook })),
			],
			count: checkedCount,
			trashed: targets.trashed,
		});
	};
	const close = (open: boolean) => !open && setDialog(null);
	const topDraft = draftIn(ROOT_FOLDER, 0);

	return (
		// biome-ignore lint/a11y/noStaticElementInteractions: a drop target only. The menu's "move to" is the keyboard way.
		<div
			className={`relative flex min-h-full flex-col gap-1 rounded-md ${over === ROOT_FOLDER ? ROOT_DROP_MARK : ""}`}
			{...dropInto(ROOT_FOLDER)}
			onDragLeave={(event) => {
				const to = event.relatedTarget;
				if (!(to instanceof Node && event.currentTarget.contains(to))) setOver(null);
			}}
		>
			<div className="flex items-center gap-0.5">
				{heading}
				<IconButton
					label={m.newWorkbook}
					className="ml-auto"
					onClick={() => startDraft({ kind: "new-workbook", folder: ROOT_FOLDER })}
				>
					<FilePlus size={16} />
				</IconButton>
				<IconButton
					label={m.newFolder}
					onClick={() => startDraft({ kind: "new-folder", parent: ROOT_FOLDER })}
				>
					<FolderPlus size={16} />
				</IconButton>
				{selectable && (
					<button type="button" className={BUTTON_GHOST} onClick={toggleSelecting}>
						{selecting ? m.finishEditing : m.editLibrary}
					</button>
				)}
			</div>
			{checkedCount > 0 && (
				<SelectionBar count={checkedCount} className="rounded-md border border-neutral-200">
					<button type="button" className={BUTTON} disabled={running} onClick={askDeleteChecked}>
						<Trash2 size={14} aria-hidden />
						{m.delete}
					</button>
				</SelectionBar>
			)}
			{shown === null ? (
				<p className="px-2 py-1 text-sm text-neutral-400">{m.loading}</p>
			) : shown.length === 0 && topDraft === null ? (
				<p className="px-2 py-1 text-sm text-neutral-500">
					{searching ? m.noSearchResults : m.noWorkbooks}
				</p>
			) : (
				<ul>
					{topDraft}
					{renderNodes(shown, 0)}
				</ul>
			)}
			<Link
				href="/trash"
				// Chrome ends a drag over a link without a drop, so during a drag the tree under it takes the drop.
				className={`mt-auto flex items-center gap-1.5 rounded-md px-1 py-1 text-sm text-neutral-500 hover:bg-neutral-100 hover:text-neutral-900 ${dragging === null ? "" : "pointer-events-none"} ${FOCUS}`}
			>
				<Trash2 size={14} className="shrink-0" aria-hidden />
				{m.trash}
			</Link>

			<MoveDialog
				open={moving !== null}
				onOpenChange={close}
				name={
					moving === null
						? ""
						: moving.kind === "folder"
							? folderName(moving.path)
							: moving.workbook.title
				}
				targets={
					moving === null || tree === null
						? []
						: moveTargets(tree, moving.kind === "folder" ? moving.path : null)
				}
				current={
					moving === null
						? ROOT_FOLDER
						: moving.kind === "folder"
							? parentFolder(moving.path)
							: moving.workbook.folder
				}
				onChoose={(folder) => moving !== null && moveTo(moving, folder)}
			/>
			<ConfirmDialog
				open={deleting !== null}
				onOpenChange={close}
				title={m.deleteWorkbookTitle(deleting?.title ?? "")}
				description={m.deleteWorkbookBody}
				confirmLabel={m.delete}
				danger
				onConfirm={() => {
					if (deleting === null) return;
					void run(() => deleteWorkbook(deleting.id)).then((done) => {
						if (done && deleting.id === currentId) navigate("/");
					});
				}}
			/>
			<ConfirmDialog
				open={deletingChecked !== null}
				onOpenChange={close}
				title={m.deleteCheckedTitle(deletingChecked?.count ?? 0)}
				description={m.deleteCheckedBody(deletingChecked?.trashed ?? 0)}
				confirmLabel={m.delete}
				danger
				onConfirm={() => {
					if (deletingChecked === null) return;
					void runEach(deletingChecked.items, async (item) => {
						if (item.kind === "folder") await deleteFolder(item.path);
						else await deleteWorkbook(item.workbook.id);
					});
				}}
			/>
			<ConfirmDialog
				open={deletingFolder !== null}
				onOpenChange={close}
				title={m.deleteFolderTitle(folderName(deletingFolder?.path ?? ""))}
				description={m.deleteFolderBody(deletingFolder?.count ?? 0)}
				confirmLabel={m.delete}
				danger
				onConfirm={() => {
					if (deletingFolder === null) return;
					void run(() => deleteFolder(deletingFolder.path)).then((done) => {
						if (
							done &&
							currentFolder !== undefined &&
							isInFolder(currentFolder, deletingFolder.path)
						)
							navigate("/");
					});
				}}
			/>
		</div>
	);
}
