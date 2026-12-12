// A stable light color per select option, so the same option looks the same everywhere.
const COLORS = [
	"bg-neutral-100 text-neutral-700",
	"bg-blue-100 text-blue-800",
	"bg-emerald-100 text-emerald-800",
	"bg-amber-100 text-amber-800",
	"bg-rose-100 text-rose-800",
	"bg-violet-100 text-violet-800",
	"bg-cyan-100 text-cyan-800",
	"bg-orange-100 text-orange-800",
] as const;

export function optionColor(optionId: string): string {
	const n = Number(optionId.slice(1));
	return COLORS[(Number.isFinite(n) ? n : 0) % COLORS.length] ?? COLORS[0];
}
