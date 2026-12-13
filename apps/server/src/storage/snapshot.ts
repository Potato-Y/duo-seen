import { mkdir, readdir, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { FORMAT_VERSION, type Sheet, sheetToCsv, slugify, type Workbook } from "@duo-seen/core";

// The generated files of a workbook folder (data-format.md). The server writes them and never
// reads them back. `changes.jsonl` is not touched here.

/** The first line names the workbook. Its directory does not: that is a random id (ADR 0015). */
const readme = (title: string) => `# ${title.replace(/\s+/g, " ")}

This folder is one workbook of duo-seen.

- changes.jsonl is the source of truth: one change per line. Do not edit it.
- workbook.json, info.md, sheets/, and bodies/ are generated from it after every change.
  Read them freely. Edits to them are overwritten.
- sheets/<sheet-id>-<name>.csv holds one sheet: UTF-8 with a byte order mark, the row id first.
- bodies/<sheet-id>/<row-id>.json holds the body of one row.
`;

export function sheetFileName(sheet: Sheet): string {
	const slug = slugify(sheet.name);
	return slug === "" ? `${sheet.id}.csv` : `${sheet.id}-${slug}.csv`;
}

async function writeAtomic(path: string, content: string): Promise<void> {
	const temporary = `${path}.tmp`;
	await writeFile(temporary, content);
	await rename(temporary, path);
}

/** Deletes every entry of `dir` whose name is not in `keep`. */
async function prune(dir: string, keep: ReadonlySet<string>): Promise<void> {
	const entries = await readdir(dir).catch(() => []);
	await Promise.all(
		entries
			.filter((name) => !keep.has(name))
			.map((name) => rm(join(dir, name), { recursive: true, force: true })),
	);
}

function manifest(state: Workbook): string {
	const sheets = state.sheets.map((sheet) => ({
		id: sheet.id,
		name: sheet.name,
		file: `sheets/${sheetFileName(sheet)}`,
		rows: sheet.rows.length,
		columns: sheet.columns,
	}));
	const { id, title, rev, createdAt, updatedAt } = state;
	const content = { format: FORMAT_VERSION, id, title, rev, createdAt, updatedAt, sheets };
	return `${JSON.stringify(content, null, "\t")}\n`;
}

async function syncBodies(dir: string, sheet: Sheet): Promise<void> {
	const bodyDir = join(dir, "bodies", sheet.id);
	const entries = Object.entries(sheet.bodies);
	await prune(bodyDir, new Set(entries.map(([rowId]) => `${rowId}.json`)));
	if (entries.length === 0) return;
	await mkdir(bodyDir, { recursive: true });
	for (const [rowId, body] of entries) {
		await writeAtomic(join(bodyDir, `${rowId}.json`), `${JSON.stringify(body, null, "\t")}\n`);
	}
}

/**
 * Brings the generated files of `dir` in line with `state`. `previous` is the state of the last
 * successful sync: a sheet that is the same object as there is skipped.
 */
export async function syncSnapshot(
	dir: string,
	state: Workbook,
	previous: Workbook | undefined,
): Promise<void> {
	await mkdir(join(dir, "sheets"), { recursive: true });
	await writeAtomic(join(dir, "README.md"), readme(state.title));
	await writeAtomic(join(dir, "workbook.json"), manifest(state));
	await writeAtomic(join(dir, "info.md"), state.info);

	const unchanged = new Set(previous?.sheets);
	for (const sheet of state.sheets) {
		if (unchanged.has(sheet)) continue;
		const csv = sheetToCsv(sheet, { rowIds: true, guardFormulas: false });
		await writeAtomic(join(dir, "sheets", sheetFileName(sheet)), csv);
		await syncBodies(dir, sheet);
	}
	await prune(join(dir, "sheets"), new Set(state.sheets.map(sheetFileName)));
	await prune(join(dir, "bodies"), new Set(state.sheets.map((sheet) => sheet.id)));
}
