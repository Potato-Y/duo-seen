import type { Body } from "@duo-seen/core";
import { ArrowDown, ArrowUp, ListPlus, Plus, Trash2 } from "lucide-react";
import type { ReactNode } from "react";
import { m } from "../../shared/messages.ts";
import { IconButton } from "../../shared/ui/icon-button.tsx";
import { Menu } from "../../shared/ui/menu.tsx";
import { BlockFields } from "./block-fields.tsx";
import {
	type BlockNode,
	COMPONENT_NAMES,
	insertBlock,
	isComponent,
	isContainer,
	moveBlock,
	type Place,
	removeBlock,
	setProps,
} from "./body-draft.ts";

type BodyBlockProps = {
	node: BlockNode;
	isRoot: boolean;
	onEdit(edit: (body: Body) => Body): void;
};

/** One element of a body draft with its fields, its controls, and the blocks inside it. */
export function BodyBlock({ node, isRoot, onEdit }: BodyBlockProps) {
	const { key, element } = node;
	const name = isComponent(element.type) ? m.bodyComponents[element.type] : element.type;
	const container = isContainer(element.type);
	const addMenu = (label: string, icon: ReactNode, place: Place) => (
		<Menu
			align="end"
			trigger={<IconButton label={label}>{icon}</IconButton>}
			entries={COMPONENT_NAMES.map((type) => ({
				kind: "item",
				label: m.bodyComponents[type],
				onSelect: () => onEdit((body) => insertBlock(body, type, place).body),
			}))}
		/>
	);

	return (
		<fieldset className="flex min-w-0 flex-col gap-2 rounded-md border border-neutral-200 bg-white p-2">
			<legend className="sr-only">{name}</legend>
			<div className="flex items-center gap-0.5">
				<span aria-hidden className="mr-auto text-xs font-medium text-neutral-500">
					{name}
				</span>
				{!isRoot && (
					<>
						<IconButton
							label={m.moveBlockUp(name)}
							onClick={() => onEdit((body) => moveBlock(body, key, -1))}
						>
							<ArrowUp size={14} />
						</IconButton>
						<IconButton
							label={m.moveBlockDown(name)}
							onClick={() => onEdit((body) => moveBlock(body, key, 1))}
						>
							<ArrowDown size={14} />
						</IconButton>
					</>
				)}
				{container &&
					addMenu(m.addBlockInside(name), <ListPlus size={14} />, { kind: "inside", key })}
				{/* After a root container, a new block belongs inside it. */}
				{!(isRoot && container) &&
					addMenu(m.addBlockAfter(name), <Plus size={14} />, { kind: "after", key })}
				<IconButton
					label={m.removeBlock(name)}
					onClick={() => onEdit((body) => removeBlock(body, key))}
				>
					<Trash2 size={14} />
				</IconButton>
			</div>
			<BlockFields
				element={element}
				onChange={(props) => onEdit((body) => setProps(body, key, props))}
			/>
			{node.children.length > 0 && (
				<div className="flex flex-col gap-2 border-l-2 border-neutral-100 pl-2">
					{node.children.map((child) => (
						<BodyBlock key={child.key} node={child} isRoot={false} onEdit={onEdit} />
					))}
				</div>
			)}
		</fieldset>
	);
}
