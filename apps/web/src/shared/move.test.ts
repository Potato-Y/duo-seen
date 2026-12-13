import { expect, test } from "vitest";
import { moveAfter } from "./move.ts";

const IDS = ["c1", "c2", "c3", "c4"];

test("an item dragged from the left lands after the target", () => {
	expect(moveAfter(IDS, "c1", "c3")).toBe("c3");
	expect(moveAfter(IDS, "c3", "c4")).toBe("c4");
});

test("an item dragged from the right lands before the target", () => {
	expect(moveAfter(IDS, "c4", "c2")).toBe("c1");
	expect(moveAfter(IDS, "c3", "c2")).toBe("c1");
});

test("an item dragged onto the first item takes the first position", () => {
	expect(moveAfter(IDS, "c3", "c1")).toBeNull();
	expect(moveAfter(IDS, "c2", "c1")).toBeNull();
});

test("an item dropped on its own place, or on an unknown item, sends nothing", () => {
	expect(moveAfter(IDS, "c2", "c2")).toBeUndefined();
	expect(moveAfter(IDS, "c2", "c9")).toBeUndefined();
	expect(moveAfter(IDS, "c9", "c2")).toBeUndefined();
});
