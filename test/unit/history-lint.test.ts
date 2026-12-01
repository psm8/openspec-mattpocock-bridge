import { describe, expect, it } from "vitest";
import { lintHistoricalLanguage } from "../../src/spec/history.js";

describe("lintHistoricalLanguage", () => {
  it("accepts text that describes the current design", () => {
    expect(lintHistoricalLanguage("# Feed\n\nShows where each tag was last heard and how old that is.\n")).toEqual([]);
  });

  it("warns on dates and change-history phrases, one finding per line", () => {
    const text = [
      "# Ingest",
      "The target was changed to 30 s on 2026-12-01.",
      "Previously the producer used one address.",
      "It no longer retries forever.",
    ].join("\n");
    expect(lintHistoricalLanguage(text, "s.md")).toMatchObject([
      { severity: "warning", code: "historical-language", file: "s.md", line: 2 },
      { severity: "warning", code: "historical-language", line: 3 },
      { severity: "warning", code: "historical-language", line: 4 },
    ]);
  });

  it("ignores inline code and fenced code", () => {
    const text = "Logs go to `runs/2026-12-01/` here.\n\n```\nversion 2026-12-01, previously\n```\n";
    expect(lintHistoricalLanguage(text)).toEqual([]);
  });
});
