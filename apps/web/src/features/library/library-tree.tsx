import {
	folderName,
	folderNameProblem,
	isInFolder,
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
	type WorkbookSummary,
} from "../../shared/api.ts";
import { m } from "../../shared/messages.ts";
import { Link, navigate, workbookPath } from "../../shared/navigation.tsx";
import { showToast } from "../../shared/toast.ts";
import { FOCUS } from "../../shared/ui/classes.ts";
import { ConfirmDialog } from "../../shared/ui/confirm-dialog.tsx";
import { IconButton } from "../../shared/ui/icon-button.tsx";
import { Menu } from "../../shared/ui/menu.tsx";
import { PromptDialog } from "../../shared/ui/prompt-dialog.tsx";
import { useStoredState } from "../../shared/use-stored-state.ts";
import {
	buildTree,
	folderToMove,
	moveTargets,
	type TreeNode,
	workbookToMove,
} from "./build-tree.ts";
import { reloadLibrary, useLibrary } from "./library-store.ts";
import { MoveDialog } from "./move-dialog.tsx";

type Movable =
	| { readonly kind: "folder"; readonly path: string }
	| { readonly kind: "workbook"; readonly workbook: WorkbookSummary };

type Dialog =
	| { readonly kind: "new-folder"; readonly parent: string }
	| { readonly kind: "rename"; readonly path: string }
	| { readonly kind: "move"; readonly item: Movable }
	| { readonly kind: "delete"; readonly workbook: WorkbookSummary };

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
const ROW_MENU =
	"size-6 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100";

/** The folders and workbooks of the library, on the home page and beside an open workbook. */
export function LibraryTree({ currentId }: { currentId?: WorkbookId }) {
	const library = useLibrary();
	const tree = useMemo(() => (library === null ? null : buildTree(library)), [library]);
	const [openFolders, setOpenFolders] = useStoredState(OPEN_FOLDERS_KEY, parseOpen);
	const [dialog, setDialog] = useState<Dialog | null>(null);
	/** The workbook or the folder that this tree drags, and the folder under the pointer that takes the drop. */
	const [dragging, setDragging] = useState<Movable | null>(null);
	const [over, setOver] = useState<string | null>(null);
	const currentFolder = library?.workbooks.find((workbook) => workbook.id === currentId)?.folder;

	// The folders above the current workbook are always open.
	const isOpen = (path: string) =>
		openFolders.includes(path) || (currentFolder !== undefined && isInFolder(currentFolder, path));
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

	const newWorkbook = async (folder: string) => {
		let id: WorkbookId | undefined;
		const done = await run(async () => {
			const workbook = await createWorkbook(
				m.untitledWorkbook,
				folder === ROOT_FOLDER ? undefined : folder,
			);
			id = workbook.id;
		});
		if (done && id !== undefined) navigate(workbookPath(id));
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
			const indent = { paddingLeft: `${4 + depth * 14}px` };
			if (node.kind === "workbook") {
				const { workbook } = node;
				const current = workbook.id === currentId;
				return (
					<li key={workbook.id}>
						<div
							className={`${ROW} ${current ? "bg-blue-50 font-medium text-blue-900" : "text-neutral-700 hover:bg-neutral-100"}`}
						>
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
								style={indent}
							>
								<span className="w-3.5 shrink-0" aria-hidden />
								<FileSpreadsheet
									size={14}
									className={`shrink-0 ${current ? "text-blue-600" : "text-neutral-400"}`}
									aria-hidden
								/>
								<span className="truncate">{workbook.title}</span>
							</Link>
							<Menu
								align="end"
								entries={[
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
			return (
				<li key={node.path} {...dropInto(node.path)}>
					<div
						className={`${ROW} ${over === node.path ? DROP_MARK : "text-neutral-700 hover:bg-neutral-100"}`}
					>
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
							style={indent}
							onClick={() => toggle(node.path)}
						>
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
							<span className="truncate">{node.name}</span>
						</button>
						<Menu
							align="end"
							entries={[
								{
									kind: "item",
									label: m.newWorkbookHere,
									icon: <FilePlus size={14} />,
									onSelect: () => void newWorkbook(node.path),
								},
								{
									kind: "item",
									label: m.newFolderInside,
									icon: <FolderPlus size={14} />,
									onSelect: () => setDialog({ kind: "new-folder", parent: node.path }),
								},
								{
									kind: "item",
									label: m.rename,
									icon: <Pencil size={14} />,
									onSelect: () => setDialog({ kind: "rename", path: node.path }),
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
									onSelect: () => void run(() => deleteFolder(node.path)),
								},
							]}
							trigger={
								<IconButton label={m.folderOptions(node.name)} className={ROW_MENU}>
									<Ellipsis size={14} />
								</IconButton>
							}
						/>
					</div>
					{open &&
						(node.children.length === 0 ? (
							<p
								className="py-1 text-xs text-neutral-400"
								style={{ paddingLeft: `${4 + (depth + 1) * 14 + 34}px` }}
							>
								{m.emptyFolder}
							</p>
						) : (
							<ul>{renderNodes(node.children, depth + 1)}</ul>
						))}
				</li>
			);
		});

	const moving = dialog?.kind === "move" ? dialog.item : null;
	const renaming = dialog?.kind === "rename" ? dialog.path : null;
	const deleting = dialog?.kind === "delete" ? dialog.workbook : null;
	const close = (open: boolean) => !open && setDialog(null);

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
			<div className="flex justify-end gap-0.5">
				<IconButton label={m.newWorkbook} onClick={() => void newWorkbook(ROOT_FOLDER)}>
					<FilePlus size={16} />
				</IconButton>
				<IconButton
					label={m.newFolder}
					onClick={() => setDialog({ kind: "new-folder", parent: ROOT_FOLDER })}
				>
					<FolderPlus size={16} />
				</IconButton>
			</div>
			{tree === null ? (
				<p className="px-2 py-1 text-sm text-neutral-400">{m.loading}</p>
			) : tree.length === 0 ? (
				<p className="px-2 py-1 text-sm text-neutral-500">{m.noWorkbooks}</p>
			) : (
				<ul>{renderNodes(tree, 0)}</ul>
			)}

			<PromptDialog
				open={dialog?.kind === "new-folder" || renaming !== null}
				onOpenChange={close}
				title={renaming === null ? m.newFolder : m.renameFolder}
				label={m.folderName}
				initial={renaming === null ? "" : folderName(renaming)}
				problem={(name) => {
					const problem = folderNameProblem(name);
					return problem === null ? null : m.folderNameProblems[problem];
				}}
				onSubmit={(name) => {
					if (dialog?.kind === "new-folder") {
						const { parent } = dialog;
						void run(() => createFolder(childPath(parent, name))).then(
							(done) => done && expand(parent),
						);
					} else if (renaming !== null && name !== folderName(renaming)) {
						const parent = parentFolder(renaming);
						const to = childPath(parent, name);
						void run(() => moveFolder(renaming, to)).then(
							(done) => done && followMove(renaming, to, parent),
						);
					}
				}}
			/>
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
		</div>
	);
}
