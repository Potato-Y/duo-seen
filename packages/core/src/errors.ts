export type ErrorCode = "invalid_input" | "unauthorized" | "forbidden" | "not_found" | "conflict";

/** An error that a caller caused and can fix. Anything else that is thrown is a bug. */
export class DomainError extends Error {
	readonly code: ErrorCode;

	constructor(code: ErrorCode, message: string) {
		super(message);
		this.name = "DomainError";
		this.code = code;
	}
}

export function invalid(message: string): DomainError {
	return new DomainError("invalid_input", message);
}

export function notFound(message: string): DomainError {
	return new DomainError("not_found", message);
}
