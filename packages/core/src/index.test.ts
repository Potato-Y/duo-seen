import { expect, test } from "vitest";
import { FORMAT_VERSION } from "./index.ts";

test("the format version is 1", () => {
	expect(FORMAT_VERSION).toBe(1);
});
