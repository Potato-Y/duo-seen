import { WORKBOOK_REFERENCE_PREFIX, type WorkbookId } from "@duo-seen/core";
import { m } from "./messages.ts";
import { showToast } from "./toast.ts";

/** Copies the reference that names a workbook to an agent (ADR 0019), and says so in a toast. */
export async function copyReference(id: WorkbookId): Promise<void> {
	const reference = `${WORKBOOK_REFERENCE_PREFIX}${id}`;
	try {
		// A page that is neither on HTTPS nor on this computer has no `navigator.clipboard`.
		await navigator.clipboard.writeText(reference);
		showToast(m.referenceCopied(reference), "info");
	} catch {
		showToast(m.referenceNotCopied(reference));
	}
}
