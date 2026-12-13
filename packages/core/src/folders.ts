import * as z from "zod";

// A folder is a directory under `workbooks/` in the data directory (ADR 0013). A folder path
// is its names joined by "/", and the root is the empty string.

export const MAX_FOLDER_NAME_LENGTH = 60;
export const MAX_FOLDER_DEPTH = 8;
export const ROOT_FOLDER = "";

const FORBIDDEN_CHARACTERS = '/\\:*?"<>|';
/** Device names that Windows does not accept as a file name. */
const RESERVED_NAMES = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

/** Why a name cannot be a folder name, or `null` when it can. The name is already trimmed. */
export function folderNameProblem(name: string): string | null {
	if (name === "") return "A folder name cannot be empty.";
	if (name.length > MAX_FOLDER_NAME_LENGTH) {
		return `A folder name can have at most ${MAX_FOLDER_NAME_LENGTH} characters.`;
	}
	for (const character of name) {
		if (FORBIDDEN_CHARACTERS.includes(character) || character.charCodeAt(0) < 32) {
			return `A folder name cannot contain ${FORBIDDEN_CHARACTERS.split("").join(" ")} or control characters.`;
		}
	}
	if (name.startsWith(".") || name.endsWith(".")) {
		return "A folder name cannot start or end with a period.";
	}
	if (RESERVED_NAMES.test(name)) return `"${name}" is a reserved name on Windows.`;
	return null;
}

/**
 * A validated folder path: Unicode NFC, each name trimmed and safe as a directory name. It is
 * safe to join onto the data directory, so only this type may reach the file system.
 */
export const FolderPathSchema = z
	.string()
	.transform((path, context) => {
		const names = path
			.normalize("NFC")
			.split("/")
			.map((name) => name.trim())
			.filter((name) => name !== "");
		if (names.length > MAX_FOLDER_DEPTH) {
			context.addIssue({
				code: "custom",
				message: `Folders can nest ${MAX_FOLDER_DEPTH} levels deep.`,
			});
			return z.NEVER;
		}
		for (const name of names) {
			const problem = folderNameProblem(name);
			if (problem !== null) {
				context.addIssue({ code: "custom", message: problem });
				return z.NEVER;
			}
		}
		return names.join("/");
	})
	.brand<"FolderPath">();
export type FolderPath = z.infer<typeof FolderPathSchema>;

export function folderNames(path: string): string[] {
	return path === ROOT_FOLDER ? [] : path.split("/");
}

/** The last name of a folder path. The root has none. */
export function folderName(path: string): string {
	return folderNames(path).at(-1) ?? "";
}

/** The path of the folder that holds this one. The parent of a top-level folder is the root. */
export function parentFolder(path: string): string {
	return folderNames(path).slice(0, -1).join("/");
}

/** Whether `path` is `ancestor` or lies inside it. Names compare without regard to case. */
export function isInFolder(path: string, ancestor: string): boolean {
	const outer = folderNames(ancestor.toLowerCase());
	const inner = folderNames(path.toLowerCase());
	return outer.every((name, index) => inner[index] === name);
}
