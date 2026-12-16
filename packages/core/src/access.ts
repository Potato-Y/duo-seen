// Who may do what (ADR 0011, ADR 0017). Service functions call `can`. Routes and tools do not decide.

/** `owner`: the person. `agent`: a request over MCP. `viewer`: read only. */
export type Role = "owner" | "agent" | "viewer";

/**
 * `read`: see workbooks. `write`: change a workbook. `manage`: create, move, or trash a workbook
 * or a folder, and restore from the trash. `purge`: delete a workbook in the trash for good.
 */
export type Action = "read" | "write" | "manage" | "purge";

const ALLOWED: Record<Role, readonly Action[]> = {
	owner: ["read", "write", "manage", "purge"],
	// Only the person decides what is lost for good (ADR 0017).
	agent: ["read", "write", "manage"],
	viewer: ["read"],
};

export function can(role: Role, action: Action): boolean {
	return ALLOWED[role].includes(action);
}
