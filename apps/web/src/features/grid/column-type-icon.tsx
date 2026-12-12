import type { ColumnType } from "@duo-seen/core";
import { Calendar, CircleChevronDown, Hash, Link, SquareCheck, Tags, Type } from "lucide-react";

const ICONS = {
	text: Type,
	number: Hash,
	checkbox: SquareCheck,
	date: Calendar,
	select: CircleChevronDown,
	multi_select: Tags,
	url: Link,
} satisfies Record<ColumnType, unknown>;

export function ColumnTypeIcon({ type }: { type: ColumnType }) {
	const Icon = ICONS[type];
	return <Icon size={14} className="shrink-0 text-neutral-400" aria-hidden />;
}
