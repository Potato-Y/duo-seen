import { type Body, validateBody } from "@duo-seen/core";
import { expect, test } from "vitest";
import {
	COMPONENT_NAMES,
	emptyBody,
	insertBlock,
	isBodyShape,
	moveBlock,
	removeBlock,
	setProps,
} from "./body-draft.ts";

// A valid value for every field of every component, as a person would type it.
const FILLED: Record<string, Record<string, unknown>> = {
	Stack: { gap: "sm" },
	Section: { title: "Section" },
	Heading: { text: "Heading", level: 1 },
	Text: { text: "Text" },
	Markdown: { text: "**Markdown**" },
	List: { items: ["one", "two"], ordered: true },
	Table: { columns: ["A", "B"], rows: [["1", "2"]] },
	KeyValue: { items: [{ key: "Key", value: "Value" }] },
	Callout: { tone: "warning", title: "Title", text: "Text" },
	Link: { text: "Link", href: "https://example.com" },
	Code: { code: "x = 1", language: "ts" },
	Divider: {},
};

function children(body: Body, key: string): readonly string[] | undefined {
	return body.elements[key]?.children;
}

test("a body built from nothing with one block of every component passes validateBody", () => {
	let body = emptyBody();
	for (const type of COMPONENT_NAMES) {
		const added = insertBlock(body, type, { kind: "inside", key: body.root });
		body = setProps(added.body, added.key, FILLED[type] ?? {});
	}
	const checked = validateBody(body);
	const types = Object.values(checked.elements).map((element) => element.type);
	for (const type of COMPONENT_NAMES) expect(types).toContain(type);
	expect(Object.keys(checked.elements)).toHaveLength(COMPONENT_NAMES.length + 1);
});

test("a block added after another lands right after it, inside a container", () => {
	const first = insertBlock(emptyBody(), "Section", { kind: "inside", key: "page" });
	const text = insertBlock(first.body, "Text", { kind: "inside", key: first.key });
	const second = insertBlock(text.body, "Text", { kind: "after", key: text.key });
	const heading = insertBlock(second.body, "Heading", { kind: "after", key: text.key });
	expect(second.key).not.toBe(text.key);
	expect(children(heading.body, first.key)).toEqual([text.key, heading.key, second.key]);
	expect(() => validateBody(heading.body)).not.toThrow();
});

test("removing a container removes its subtree", () => {
	const section = insertBlock(emptyBody(), "Section", { kind: "inside", key: "page" });
	const inner = insertBlock(section.body, "Stack", { kind: "inside", key: section.key });
	const leaf = insertBlock(inner.body, "Text", { kind: "inside", key: inner.key });
	const kept = insertBlock(leaf.body, "Divider", { kind: "inside", key: "page" });
	const body = removeBlock(kept.body, section.key);
	expect(Object.keys(body.elements).sort()).toEqual(["page", kept.key].sort());
	expect(children(body, "page")).toEqual([kept.key]);
	expect(() => validateBody(body)).not.toThrow();
});

test("a move at the first or the last position changes nothing", () => {
	const a = insertBlock(emptyBody(), "Text", { kind: "inside", key: "page" });
	const b = insertBlock(a.body, "Code", { kind: "inside", key: "page" });
	expect(moveBlock(b.body, a.key, -1)).toBe(b.body);
	expect(moveBlock(b.body, b.key, 1)).toBe(b.body);
	expect(moveBlock(b.body, "page", 1)).toBe(b.body);
	expect(children(moveBlock(b.body, a.key, 1), "page")).toEqual([b.key, a.key]);
	expect(children(moveBlock(b.body, b.key, -1), "page")).toEqual([b.key, a.key]);
});

test("a block added after a root that is not a container wraps the root", () => {
	const lone: Body = {
		root: "only",
		elements: { only: { type: "Heading", props: { text: "x" } } },
	};
	const added = insertBlock(lone, "Text", { kind: "after", key: "only" });
	expect(added.body.root).not.toBe("only");
	expect(children(added.body, added.body.root)).toEqual(["only", added.key]);
	expect(() => validateBody(added.body)).not.toThrow();
});

test("the editor takes only a body whose elements form one tree", () => {
	const text = { type: "Text", props: { text: "x" } };
	const stack = (children: string[]) => ({ type: "Stack", props: {}, children });
	expect(isBodyShape({ root: "a", elements: { a: stack(["b"]), b: text } })).toBe(true);
	// A cycle, a shared child, a missing child, a missing root, and an element that is not reached.
	expect(isBodyShape({ root: "a", elements: { a: stack(["b"]), b: stack(["a"]) } })).toBe(false);
	expect(
		isBodyShape({
			root: "a",
			elements: { a: stack(["b", "c"]), b: stack(["d"]), c: stack(["d"]), d: text },
		}),
	).toBe(false);
	expect(isBodyShape({ root: "a", elements: { a: stack(["nope"]) } })).toBe(false);
	expect(isBodyShape({ root: "nope", elements: { a: text } })).toBe(false);
	expect(isBodyShape({ root: "a", elements: { a: text, orphan: text } })).toBe(false);
	expect(isBodyShape("not a body")).toBe(false);
});
