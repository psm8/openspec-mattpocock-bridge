import { splitLines } from "../markdown.js";
import type { Finding } from "../lint/finding.js";

/**
 * Words that tell the story of how the design got here rather than what it is. A living spec
 * describes the current design; its history belongs in git, ADRs, experiments and the tracker.
 * A warning, not an error: "where each tag was last heard" is fine, so a human decides.
 */
const HISTORY =
  /\b\d{4}-\d{2}-\d{2}\b|\b(previously|originally|initially|no longer|used to|anymore|as of|until now|so far|(?:was|were|has been|have been) (?:changed|replaced|renamed|moved|removed|dropped|added)|changed (?:to|from))\b/i;

export function lintHistoricalLanguage(text: string, file = ""): Finding[] {
  const findings: Finding[] = [];
  let fenced = false;
  splitLines(text).forEach((line, i) => {
    if (/^\s*(```|~~~)/.test(line)) {
      fenced = !fenced;
      return;
    }
    if (fenced) return;
    const match = HISTORY.exec(line.replace(/`[^`]*`/g, ""));
    if (match) {
      findings.push({
        severity: "warning",
        code: "historical-language",
        file,
        line: i + 1,
        message: `'${match[0]}' reads as project history; describe the current design (history lives in git, ADRs and the tracker)`,
      });
    }
  });
  return findings;
}
