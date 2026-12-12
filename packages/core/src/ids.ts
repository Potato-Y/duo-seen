import { type WorkbookId, WorkbookIdSchema } from "./model.ts";

const MAX_SLUG_LENGTH = 40;

/** Lower-case letters and digits of any script, joined by hyphens. Safe as a file name. */
export function slugify(text: string): string {
	return text
		.normalize("NFC")
		.toLowerCase()
		.replace(/[^\p{L}\p{N}]+/gu, "-")
		.slice(0, MAX_SLUG_LENGTH)
		.replace(/^-+|-+$/g, "");
}

/** Builds a workbook id from a title and a short random suffix that the caller supplies. */
export function workbookIdFrom(title: string, suffix: string): WorkbookId {
	const slug = slugify(title);
	return WorkbookIdSchema.parse(slug === "" ? `workbook-${suffix}` : `${slug}-${suffix}`);
}
