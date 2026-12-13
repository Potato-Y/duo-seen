import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { unzip, zip } from "./zip.ts";

const FILES = new Map([
	["index.html", "<h1>제목</h1>\n"],
	["sheets/s1.html", `${"가나다 abc ".repeat(500)}\n`],
	["rows/s1/r1.html", ""],
]);
const WHEN = new Date("2026-12-13T05:06:08Z");

test("an archive gives back the same files", () => {
	expect(unzip(zip(FILES, WHEN))).toEqual(FILES);
});

test("the archive is deterministic and smaller than its content", () => {
	const first = zip(FILES, WHEN);
	expect(zip(FILES, WHEN).equals(first)).toBe(true);
	expect(first.length).toBeLessThan(FILES.get("sheets/s1.html")?.length ?? 0);
});

test("the system unzip tool accepts the archive and extracts Korean text unchanged", () => {
	const dir = mkdtempSync(join(tmpdir(), "duo-seen-zip-"));
	try {
		const archive = join(dir, "out.zip");
		writeFileSync(archive, zip(FILES, WHEN));
		execFileSync("unzip", ["-q", archive, "-d", join(dir, "out")]);
		expect(readFileSync(join(dir, "out", "index.html"), "utf8")).toBe("<h1>제목</h1>\n");
		expect(readFileSync(join(dir, "out", "rows", "s1", "r1.html"), "utf8")).toBe("");
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
