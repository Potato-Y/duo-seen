import { LOCALE } from "./messages.ts";

const RELATIVE = new Intl.RelativeTimeFormat(LOCALE, { numeric: "auto" });
const ABSOLUTE = new Intl.DateTimeFormat(LOCALE, { dateStyle: "medium", timeStyle: "medium" });
const STEPS: readonly [Intl.RelativeTimeFormatUnit, number][] = [
	["second", 60],
	["minute", 60],
	["hour", 24],
	["day", 7],
	["week", 4.35],
	["month", 12],
	["year", Number.POSITIVE_INFINITY],
];

/** "3 minutes ago" for an ISO 8601 time, in the page language. */
export function relativeTime(iso: string, now: number = Date.now()): string {
	// A time slightly ahead of this clock is skew between server and browser: say "now".
	let value = Math.min(0, (Date.parse(iso) - now) / 1000);
	for (const [unit, size] of STEPS) {
		if (Math.abs(value) < size) return RELATIVE.format(Math.round(value), unit);
		value /= size;
	}
	return ABSOLUTE.format(new Date(iso));
}

export function absoluteTime(iso: string): string {
	return ABSOLUTE.format(new Date(iso));
}
