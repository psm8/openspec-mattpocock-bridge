import { headings, splitLines } from "../markdown.js";
import type { Finding } from "../lint/finding.js";
import { storyBodyFindings } from "../spec/lint.js";

const REQUIREMENT = /^Requirement:\s*(.+)$/;
const STORY_SECTION = /^(ADDED|MODIFIED)\s+Requirements$/i;

/**
 * Applies the living spec's story rules to the ADDED and MODIFIED requirements of a delta, so a
 * story that archive would refuse fails while the change is still being proposed.
 */
export function lintDelta(text: string, file = ""): Finding[] {
  const lines = splitLines(text);
  const all = headings(lines);
  const findings: Finding[] = [];
  const sections = all.filter((h) => h.level === 2);

  sections.forEach((section, i) => {
    if (!STORY_SECTION.test(section.text)) return;
    const end = sections[i + 1]?.line ?? lines.length;
    const blocks = all.filter((h) => h.level === 3 && h.line > section.line && h.line < end && REQUIREMENT.test(h.text));
    blocks.forEach((block, j) => {
      const name = REQUIREMENT.exec(block.text)![1]!.trim();
      const blockEnd = blocks[j + 1]?.line ?? end;
      const firstScenario = all.find((h) => h.level === 4 && h.line > block.line && h.line < blockEnd)?.line ?? blockEnd;
      const beforeScenarios = lines.slice(block.line + 1, firstScenario).join("\n");
      for (const f of storyBodyFindings(name, beforeScenarios)) {
        findings.push({ severity: "error", code: f.code, file, line: block.line + 1, message: f.message });
      }
    });
  });

  return findings;
}
