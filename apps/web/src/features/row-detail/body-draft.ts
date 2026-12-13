import {
	BODY_COMPONENTS,
	type Body,
	type BodyComponentName,
	type BodyElement,
	BodySchema,
} from "@duo-seen/core";
import type * as z from "zod";

// The pure edits behind the body editor. A draft is a `Body` that may not be valid yet:
// `validateBody` runs when the person saves.

type Components = typeof BODY_COMPONENTS;
type Props = BodyElement["props"];

/** The props of a new block. A component added to the catalog must be added here too. */
export const DEFAULT_PROPS: {
	readonly [K in BodyComponentName]: z.input<Components[K]["props"]>;
} = {
	Stack: {},
	Section: { title: "" },
	Heading: { text: "", level: 2 },
	Text: { text: "" },
	Markdown: { text: "" },
	List: { items: [] },
	Table: { columns: [""], rows: [[""]] },
	KeyValue: { items: [{ key: "", value: "" }] },
	Callout: { tone: "info", text: "" },
	Link: { text: "", href: "https://" },
	Code: { code: "" },
	Divider: {},
};

export function isComponent(type: string): type is BodyComponentName {
	return Object.hasOwn(BODY_COMPONENTS, type);
}

export const COMPONENT_NAMES: readonly BodyComponentName[] =
	Object.keys(BODY_COMPONENTS).filter(isComponent);

export function isContainer(type: string): boolean {
	return isComponent(type) && BODY_COMPONENTS[type].children;
}

/** Whether a parsed JSON value has the shape of a body with its root, valid or not. */
export function isBodyShape(value: unknown): value is Body {
	const body = BodySchema.safeParse(value);
	return body.success && isTree(body.data);
}

/**
 * Whether every element is reached from the root exactly once. The editor shows and edits a
 * tree: a cycle or a shared child would make "remove this block" remove its own parent.
 */
function isTree(body: Body): boolean {
	const seen = new Set<string>();
	const pending = [body.root];
	for (let key = pending.pop(); key !== undefined; key = pending.pop()) {
		const element = body.elements[key];
		if (element === undefined || seen.has(key)) return false;
		seen.add(key);
		pending.push(...(element.children ?? []));
	}
	return seen.size === Object.keys(body.elements).length;
}

export function emptyBody(): Body {
	return { root: "page", elements: { page: { type: "Stack", props: {} } } };
}

export function parentOf(body: Body, key: string): string | undefined {
	return Object.keys(body.elements).find((parent) =>
		body.elements[parent]?.children?.includes(key),
	);
}

function newKey(elements: Body["elements"], type: BodyComponentName): string {
	const prefix = type.toLowerCase();
	let n = 1;
	while (Object.hasOwn(elements, `${prefix}${n}`)) n += 1;
	return `${prefix}${n}`;
}

export type Place = { readonly kind: "after" | "inside"; readonly key: string };

/**
 * Adds a block with the default props of its component. A block after the root wraps the root
 * in a `Stack`, with the old root as its first child, because a body has one root.
 */
export function insertBlock(
	body: Body,
	type: BodyComponentName,
	place: Place,
): { body: Body; key: string } {
	const key = newKey(body.elements, type);
	const elements = {
		...body.elements,
		[key]: { type, props: structuredClone(DEFAULT_PROPS[type]) },
	};
	if (place.kind === "after" && place.key === body.root) {
		const root = newKey(elements, "Stack");
		elements[root] = { type: "Stack", props: {}, children: [body.root, key] };
		return { body: { root, elements }, key };
	}
	const parentKey = place.kind === "inside" ? place.key : parentOf(body, place.key);
	const parent = parentKey === undefined ? undefined : body.elements[parentKey];
	if (parentKey === undefined || parent === undefined) {
		throw new Error(`No block "${place.key}" to add after or inside.`);
	}
	const children = parent.children ?? [];
	const at = place.kind === "inside" ? children.length : children.indexOf(place.key) + 1;
	elements[parentKey] = { ...parent, children: children.toSpliced(at, 0, key) };
	return { body: { root: body.root, elements }, key };
}

/** Removes a block and every block inside it. Removing the root leaves an empty body. */
export function removeBlock(body: Body, key: string): Body {
	if (key === body.root) return emptyBody();
	const removed = new Set<string>();
	const pending = [key];
	for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
		if (removed.has(next)) continue;
		removed.add(next);
		pending.push(...(body.elements[next]?.children ?? []));
	}
	const elements: Body["elements"] = {};
	for (const [name, element] of Object.entries(body.elements)) {
		if (removed.has(name)) continue;
		elements[name] = element.children?.includes(key)
			? { ...element, children: element.children.filter((child) => child !== key) }
			: element;
	}
	return { root: body.root, elements };
}

/** Moves a block one place among its siblings. At either end, it returns the same body. */
export function moveBlock(body: Body, key: string, by: -1 | 1): Body {
	const parentKey = parentOf(body, key);
	const parent = parentKey === undefined ? undefined : body.elements[parentKey];
	const children = parent?.children;
	if (parentKey === undefined || parent === undefined || children === undefined) return body;
	const from = children.indexOf(key);
	const to = from + by;
	if (to < 0 || to >= children.length) return body;
	const moved = children.toSpliced(from, 1).toSpliced(to, 0, key);
	return {
		root: body.root,
		elements: { ...body.elements, [parentKey]: { ...parent, children: moved } },
	};
}

export function setProps(body: Body, key: string, props: Props): Body {
	const element = body.elements[key];
	if (element === undefined) return body;
	return { root: body.root, elements: { ...body.elements, [key]: { ...element, props } } };
}

export type BlockNode = {
	readonly key: string;
	readonly element: BodyElement;
	readonly children: readonly BlockNode[];
};

/**
 * The blocks reachable from the root, for display. A draft from raw JSON may list a missing
 * child, a cycle, or a shared child: each key shows once, and `validateBody` reports the rest.
 */
export function blockTree(body: Body): BlockNode | undefined {
	const seen = new Set<string>();
	const build = (key: string): BlockNode[] => {
		const element = body.elements[key];
		if (element === undefined || seen.has(key)) return [];
		seen.add(key);
		return [{ key, element, children: (element.children ?? []).flatMap(build) }];
	};
	return build(body.root)[0];
}
