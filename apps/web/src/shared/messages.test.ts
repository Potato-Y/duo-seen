import { summarizeChange } from "@duo-seen/core";
import { expect, test } from "vitest";
import { buildScenario } from "../../../../packages/core/src/fixtures/scenario.ts";
import { MESSAGES } from "./messages.ts";

const { changes } = buildScenario();
const third = changes[2];
if (third === undefined) throw new Error("The scenario is shorter than expected.");
// The scenario has no restore, so one is made from an existing change.
const ALL = [...changes, { ...third, restore: 2 }];

test.each(Object.entries(MESSAGES))(
	"%s summaries describe every change of the scenario",
	(_, messages) => {
		for (const change of ALL) {
			const lines = summarizeChange(change, messages.summary);
			expect(lines.length, `revision ${change.rev}`).toBeGreaterThan(0);
			for (const line of lines) {
				expect(line.trim(), `revision ${change.rev}`).not.toBe("");
				expect(line, `revision ${change.rev}`).not.toMatch(/undefined|NaN|\[object/);
			}
		}
	},
);

test("Korean summaries are Korean", () => {
	const lines = changes.flatMap((applied) => summarizeChange(applied, MESSAGES.ko.summary));
	expect(lines).toContain(
		'Companies: "삼성SDI" 행을 수정했습니다 (Price: 100 → 120, Status: Todo → Done)',
	);
	expect(lines).toContain('"Battery makers" 워크북을 만들었습니다');
	expect(lines).toContain("3번 변경의 설명을 수정했습니다");
});
