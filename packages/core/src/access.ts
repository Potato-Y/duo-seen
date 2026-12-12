// Who may do what (ADR 0011). Service functions call `can`. Routes and tools do not decide.

export type Role = "owner" | "viewer";

/** `read`: see workbooks. `write`: change a workbook. `manage`: create or delete a workbook. */
export type Action = "read" | "write" | "manage";

export function can(role: Role, action: Action): boolean {
	return role === "owner" || action === "read";
}
