import { folderName, folderNames, isInFolder, parentFolder, ROOT_FOLDER } from "@duo-seen/core";
import type { Library, WorkbookSummary } from "../../shared/api.ts";
import { LOCALE } from "../../shared/messages.ts";

export type FolderNode = {
	readonly kind: "folder";
	readonly path: string;
	readonly name: string;
	readonly children: readonly TreeNode[];
};
export type WorkbookNode = { readonly kind: "workbook"; readonly workbook: WorkbookSummary };
export type TreeNode = FolderNode | WorkbookNode;

// `numeric` puts "10" after "9".
const collator = new Intl.Collator(LOCALE, { numeric: true });

/** The library as nested nodes: in each folder its folders first, then its workbooks, by name. */
export function buildTree({ folders, workbooks }: Library): TreeNode[] {
	const subfolders = new Map<string, string[]>([[ROOT_FOLDER, []]]);
	const contents = new Map<string, WorkbookSummary[]>();
	// A folder that the listing leaves out but that holds something still gets a node.
	const addFolder = (path: string): void => {
		if (subfolders.has(path)) return;
		subfolders.set(path, []);
		const parent = parentFolder(path);
		addFolder(parent);
		subfolders.get(parent)?.push(path);
	};
	for (const path of folders) addFolder(path);
	for (const workbook of workbooks) {
		addFolder(workbook.folder);
		contents.set(workbook.folder, [...(contents.get(workbook.folder) ?? []), workbook]);
	}
	const childrenOf = (path: string): TreeNode[] => [
		...(subfolders.get(path) ?? [])
			.map((child): FolderNode => {
				return {
					kind: "folder",
					path: child,
					name: folderName(child),
					children: childrenOf(child),
				};
			})
			.sort((a, b) => collator.compare(a.name, b.name)),
		...(contents.get(path) ?? [])
			.map((workbook): WorkbookNode => ({ kind: "workbook", workbook }))
			.sort((a, b) => collator.compare(a.workbook.title, b.workbook.title)),
	];
	return childrenOf(ROOT_FOLDER);
}

export type MoveTarget = { readonly path: string; readonly depth: number };

/**
 * The folders that an item can move to, in tree order, the root first. A folder cannot move into
 * itself or below itself, so `moving` leaves out its own subtree.
 */
export function moveTargets(tree: readonly TreeNode[], moving: string | null): MoveTarget[] {
	const targets: MoveTarget[] = [{ path: ROOT_FOLDER, depth: 0 }];
	const visit = (nodes: readonly TreeNode[]): void => {
		for (const node of nodes) {
			if (node.kind !== "folder" || (moving !== null && isInFolder(node.path, moving))) continue;
			targets.push({ path: node.path, depth: folderNames(node.path).length });
			visit(node.children);
		}
	};
	visit(tree);
	return targets;
}

/**
 * The workbook that a drop of `id` on `folder` moves, or `null` when the drop sends nothing: the id
 * is not in the library, or the workbook is already in that folder.
 */
export function workbookToMove(
	workbooks: readonly WorkbookSummary[],
	id: string,
	folder: string,
): WorkbookSummary | null {
	const workbook = workbooks.find((candidate) => candidate.id === id);
	return workbook === undefined || workbook.folder === folder ? null : workbook;
}

/**
 * The folder that a drop of the folder `path` on `folder` moves, or `null` when the drop sends
 * nothing: the folder is already there, or it would go into itself or below itself.
 */
export function folderToMove(path: string, folder: string): string | null {
	const stays = path === ROOT_FOLDER || parentFolder(path) === folder || isInFolder(folder, path);
	return stays ? null : path;
}
