import { open, readFile, truncate } from "node:fs/promises";
import { type Change, ChangeSchema } from "@duo-seen/core";

/** The log file is damaged or comes from a newer version. The message names the file and line. */
export class LogError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "LogError";
	}
}

/** Appends one change and syncs it to disk before it returns (ADR 0003). */
export async function appendChange(file: string, change: Change): Promise<void> {
	const handle = await open(file, "a");
	try {
		const { size } = await handle.stat();
		try {
			await handle.appendFile(`${JSON.stringify(change)}\n`);
			await handle.sync();
		} catch (error) {
			// A failed write, such as a full disk, can leave part of the line. Remove it: a later
			// append would bury it in the middle of the log, and the workbook would no longer load.
			await handle.truncate(size).catch(() => {});
			throw error;
		}
	} finally {
		await handle.close();
	}
}

function parseJson(text: string): { ok: true; value: unknown } | { ok: false } {
	try {
		return { ok: true, value: JSON.parse(text) };
	} catch {
		return { ok: false };
	}
}

function describeIssue(value: unknown, issue: { path: PropertyKey[]; message: string }): string {
	// An op kind this version does not know means a newer version wrote the log (ADR 0004).
	const [, index, field] = issue.path;
	if (issue.path[0] === "ops" && field === "op" && typeof index === "number") {
		const parsed = ChangeSchema.shape.ops.element.options.map((option) => option.shape.op.value);
		const ops = typeof value === "object" && value !== null && "ops" in value ? value.ops : [];
		const op: unknown = Array.isArray(ops) ? ops[index]?.op : undefined;
		if (typeof op === "string" && !parsed.some((kind) => kind === op)) {
			return `unknown operation kind "${op}". A newer version of duo-seen wrote this log.`;
		}
	}
	return `${issue.path.join(".") || "line"}: ${issue.message}`;
}

/**
 * Reads a change log. Removes a last line that is not complete JSON, because that write was
 * never acknowledged. Throws `LogError` on any other bad line.
 */
export async function readLog(file: string): Promise<Change[]> {
	const text = await readFile(file, "utf8");
	const lines = text.split("\n");
	if (lines.at(-1) === "") lines.pop();
	const last = lines.at(-1);
	if (last !== undefined && !parseJson(last).ok) {
		lines.pop();
		await truncate(file, Buffer.byteLength(lines.map((line) => `${line}\n`).join("")));
		console.warn(`${file}: removed an incomplete last line (an unacknowledged write).`);
	} else if (last !== undefined && !text.endsWith("\n")) {
		// A complete last line without its line break: restore it so the next append starts clean.
		const handle = await open(file, "a");
		await handle.appendFile("\n");
		await handle.close();
	}

	return lines.map((line, index) => {
		const where = `${file} line ${index + 1}`;
		const json = parseJson(line);
		if (!json.ok) throw new LogError(`${where}: not valid JSON.`);
		const result = ChangeSchema.safeParse(json.value);
		if (!result.success) {
			const issue = result.error.issues[0];
			throw new LogError(
				`${where}: ${issue ? describeIssue(json.value, issue) : "invalid change."}`,
			);
		}
		if (result.data.rev !== index + 1) {
			throw new LogError(`${where}: expected rev ${index + 1} but found ${result.data.rev}.`);
		}
		return result.data;
	});
}
