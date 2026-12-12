import { expect, test } from "vitest";
import { DomainError, describeBodyCatalog, validateBody } from "./index.ts";

const text = (value: string) => ({ type: "Text", props: { text: value } });

function rejected(body: unknown): boolean {
	try {
		validateBody(body);
	} catch (error) {
		if (error instanceof DomainError && error.code === "invalid_input") return true;
		throw error;
	}
	return false;
}

test("a valid body is returned as it was given", () => {
	const body = {
		root: "page",
		elements: {
			page: { type: "Stack", props: { gap: "md" }, children: ["a", "b"] },
			a: text("one"),
			b: { type: "Link", props: { text: "site", href: "https://example.com" } },
		},
	};
	expect(validateBody(body)).toEqual(body);
});

test("an element that is its own child is rejected", () => {
	expect(
		rejected({ root: "a", elements: { a: { type: "Stack", props: {}, children: ["a"] } } }),
	).toBe(true);
});

test("a cycle between two elements is rejected", () => {
	const stack = (child: string) => ({ type: "Stack", props: {}, children: [child] });
	expect(rejected({ root: "a", elements: { a: stack("b"), b: stack("a") } })).toBe(true);
});

test("an element with two parents is rejected", () => {
	const elements = {
		root: { type: "Stack", props: {}, children: ["x", "y"] },
		x: { type: "Stack", props: {}, children: ["shared"] },
		y: { type: "Stack", props: {}, children: ["shared"] },
		shared: text("twice"),
	};
	expect(rejected({ root: "root", elements })).toBe(true);
});

test("a missing child, an unreachable element, and a missing root are rejected", () => {
	expect(
		rejected({ root: "a", elements: { a: { type: "Stack", props: {}, children: ["nope"] } } }),
	).toBe(true);
	expect(rejected({ root: "a", elements: { a: text("x"), orphan: text("y") } })).toBe(true);
	expect(rejected({ root: "nope", elements: { a: text("x") } })).toBe(true);
});

test("an unknown component and an undeclared prop are rejected", () => {
	expect(rejected({ root: "a", elements: { a: { type: "Script", props: {} } } })).toBe(true);
	expect(
		rejected({ root: "a", elements: { a: { type: "Text", props: { text: "x", onClick: "y" } } } }),
	).toBe(true);
	expect(rejected({ root: "a", elements: { a: { type: "constructor", props: {} } } })).toBe(true);
});

test("a link that is not http, https, or mailto is rejected", () => {
	const link = (href: string) => ({
		root: "a",
		elements: { a: { type: "Link", props: { text: "x", href } } },
	});
	expect(rejected(link("javascript:alert(1)"))).toBe(true);
	expect(rejected(link("data:text/html,<script>"))).toBe(true);
	expect(rejected(link("mailto:a@example.com"))).toBe(false);
});

test("a body over the size limit is rejected", () => {
	const stack = (paragraphs: number) => {
		const keys = Array.from({ length: paragraphs }, (_, index) => `p${index}`);
		return {
			root: "page",
			elements: {
				page: { type: "Stack", props: {}, children: keys },
				...Object.fromEntries(keys.map((key) => [key, text("가".repeat(15_000))])),
			},
		};
	};
	// The limit is 60,000 characters of JSON. Five paragraphs are 75,000, three are 45,000.
	expect(rejected(stack(5))).toBe(true);
	expect(rejected(stack(3))).toBe(false);
});

test("fields outside the static subset are rejected", () => {
	const element = text("x");
	expect(rejected({ root: "a", elements: { a: element }, state: { n: 1 } })).toBe(true);
	expect(rejected({ root: "a", elements: { a: { ...element, on: { press: "x" } } } })).toBe(true);
	expect(rejected({ root: "a", elements: { a: { ...text("x"), children: ["a"] } } })).toBe(true);
});

test("the catalog description lists each component with its props and holds a valid example", () => {
	const description = describeBodyCatalog();
	expect(description).toContain("- Heading {text: string, level?: 1 | 2 | 3}: A heading.");
	expect(description).toContain(
		'- Stack {gap?: "sm" | "md" | "lg"} + children: Children stacked vertically.',
	);
	expect(description).toContain("- Table {columns: string[], rows: string[][]}");
	const example = description.split("Example: ")[1];
	expect(rejected(JSON.parse(example ?? "null"))).toBe(false);
});
