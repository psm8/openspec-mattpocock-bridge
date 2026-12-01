import { describe, expect, it } from "vitest";
import { lintDelta } from "../../src/delta/lint.js";

const delta = (body: string) => `## ADDED Requirements

### Requirement: Paging
${body}

#### Scenario: broker down
- **WHEN** a broker stops
- **THEN** someone is paged
`;

describe("lintDelta", () => {
  it("accepts a story sentence and a SHALL line", () => {
    expect(lintDelta(delta("As an on-call engineer, I want a page, so that I act.\nThe system SHALL page."))).toEqual([]);
  });

  it("fails a story that does not start with 'As a' or 'As an', at the requirement heading", () => {
    const findings = lintDelta(delta("As the on-call engineer, I want a page, so that I act.\nThe system SHALL page."), "d.md");
    expect(findings).toMatchObject([{ severity: "error", code: "story-sentence", file: "d.md", line: 3 }]);
    expect(findings[0]!.message).toContain("'As an on-call engineer', not 'As the on-call engineer'");
  });

  it("fails a story without SHALL or MUST", () => {
    expect(lintDelta(delta("As a nurse, I want ages, so that I trust the map."))).toMatchObject([{ code: "story-shall" }]);
  });

  it("checks MODIFIED stories and ignores REMOVED and RENAMED ones", () => {
    const text = `## MODIFIED Requirements

### Requirement: Paging
Pages people.

#### Scenario: x
- **WHEN** a
- **THEN** b

## REMOVED Requirements

### Requirement: Old
**Reason**: gone

## RENAMED Requirements
- FROM: \`### Requirement: A\`
- TO: \`### Requirement: B\`
`;
    expect(lintDelta(text).map((f) => `${f.code}:${f.line}`)).toEqual(["story-sentence:3", "story-shall:3"]);
  });
});

describe("lintRepo on active changes", () => {
  it("lints the delta specs of active changes, not archived ones", async () => {
    const { mkdirSync, mkdtempSync, rmSync, writeFileSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const { lintRepo } = await import("../../src/commands/lint.js");
    const root = mkdtempSync(join(tmpdir(), "openspec-matt-"));
    try {
      const bad = delta("As the risk officer, I want safety, so that I sleep.\nThe system SHALL keep it.");
      mkdirSync(join(root, "openspec/changes/add-paging/specs/alerting"), { recursive: true });
      writeFileSync(join(root, "openspec/changes/add-paging/specs/alerting/spec.md"), bad);
      expect(lintRepo(root)).toMatchObject([
        { code: "story-sentence", file: "openspec/changes/add-paging/specs/alerting/spec.md", line: 3 },
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
