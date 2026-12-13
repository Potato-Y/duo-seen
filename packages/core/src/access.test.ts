import { expect, test } from "vitest";
import { can } from "./index.ts";

test("an owner may do everything", () => {
	expect([can("owner", "read"), can("owner", "write"), can("owner", "manage")]).toEqual([
		true,
		true,
		true,
	]);
});

test("a viewer, the role planned for guests, may only read", () => {
	expect([can("viewer", "read"), can("viewer", "write"), can("viewer", "manage")]).toEqual([
		true,
		false,
		false,
	]);
});
