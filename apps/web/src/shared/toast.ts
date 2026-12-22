import { useSyncExternalStore } from "react";

// One list of toasts for the whole page. A toast closes itself after a few seconds.

export type Toast = {
	readonly id: number;
	readonly message: string;
	readonly tone: "error" | "info";
};

const TOAST_MS = 6000;
let toasts: readonly Toast[] = [];
let nextId = 1;
const listeners = new Set<() => void>();

function emit(next: readonly Toast[]): void {
	toasts = next;
	for (const listener of listeners) listener();
}

export function dismissToast(id: number): void {
	emit(toasts.filter((toast) => toast.id !== id));
}

export function showToast(message: string, tone: Toast["tone"] = "error"): void {
	const id = nextId++;
	emit([...toasts, { id, message, tone }]);
	setTimeout(() => dismissToast(id), TOAST_MS);
}

function subscribe(listener: () => void): () => void {
	listeners.add(listener);
	return () => listeners.delete(listener);
}

export function useToasts(): readonly Toast[] {
	return useSyncExternalStore(subscribe, () => toasts);
}
