import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parse } from "yaml";
import { ASSETS, MATT_SKILLS, init, mattInstallArgs } from "../../src/commands/init.js";
import { bootstrap } from "../../src/commands/bootstrap.js";
import { lintRepo } from "../../src/commands/lint.js";
import { UsageError } from "../../src/change.js";

let root: string;
let home: string;
const savedHome = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "openspec-matt-init-"));
  home = mkdtempSync(join(tmpdir(), "openspec-matt-home-"));
  process.env.HOME = home;
  process.env.USERPROFILE = home;
});
afterEach(() => {
  Object.assign(process.env, savedHome);
  rmSync(root, { recursive: true, force: true });
  rmSync(home, { recursive: true, force: true });
});

describe("init", () => {
  it("needs openspec init first", () => {
    expect(() => init(root)).toThrow(UsageError);
  });

  it("installs schemas, config, docs/specs, CI and the bootstrap skill", () => {
    mkdirSync(join(root, "openspec"));
    mkdirSync(join(root, ".github"));
    writeFileSync(join(root, "CONTEXT.md"), "# X\n");
    const report = init(root);

    expect(existsSync(join(root, "openspec/schemas/matt/schema.yaml"))).toBe(true);
    expect(existsSync(join(root, "openspec/schemas/matt-lite/templates/tasks.md"))).toBe(true);
    expect(existsSync(join(root, "docs/specs"))).toBe(true);
    expect(existsSync(join(root, ".github/workflows/openspec-matt.yml"))).toBe(true);
    expect(existsSync(join(root, ".agents/skills/matt-bootstrap/SKILL.md"))).toBe(true);
    expect(existsSync(join(root, ".claude/skills/matt-bootstrap"))).toBe(false);
    for (const file of ["SKILL.md", "TEMPLATE.md"]) expect(existsSync(join(root, ".agents/skills/system-design", file))).toBe(true);
    const config = parse(readFileSync(join(root, "openspec/config.yaml"), "utf8"));
    expect(config.schema).toBe("matt");
    expect(config.operations.archive.guidance).toEqual(expect.arrayContaining([expect.stringContaining("openspec-matt archive")]));
    expect(report.next.join("\n")).toContain("git mv CONTEXT.md GLOSSARY.md");
    expect(report.next.join("\n")).toContain("skills@1.9.0 add mattpocock/skills");
  });

  it("keeps existing config and context, and is idempotent", () => {
    mkdirSync(join(root, "openspec"));
    writeFileSync(
      join(root, "openspec/config.yaml"),
      "# team config\nschema: spec-driven\ncontext: |\n  Tech stack: Java 21.\nrules:\n  proposal:\n    - Keep it short\n",
    );
    init(root, { ci: "none" });
    init(root, { ci: "none" });
    const text = readFileSync(join(root, "openspec/config.yaml"), "utf8");
    const config = parse(text);
    expect(text).toContain("# team config");
    expect(config.schema).toBe("matt");
    expect(config.rules.proposal).toEqual(["Keep it short"]);
    expect(config.context).toContain("Tech stack: Java 21.");
    expect(config.context.match(/This project uses openspec-matt/g)).toHaveLength(1);
  });
});

describe("init on a repo that already uses openspec-matt", () => {
  const github = () => {
    mkdirSync(join(root, "openspec"));
    mkdirSync(join(root, ".github/workflows"), { recursive: true });
  };

  it("skips the bootstrap skill once docs/specs has a living spec", () => {
    github();
    mkdirSync(join(root, "docs/specs"), { recursive: true });
    writeFileSync(join(root, "docs/specs/checkout.md"), "# Checkout\n");
    const report = init(root);

    expect(existsSync(join(root, ".agents/skills/matt-bootstrap"))).toBe(false);
    expect(report.next.join("\n")).not.toContain("matt-bootstrap");
  });

  it("skips its workflow when another workflow already runs openspec-matt lint", () => {
    github();
    writeFileSync(join(root, ".github/workflows/docs.yml"), "jobs:\n  docs:\n    steps:\n      - run: npx -y openspec-matt@0 lint\n");
    const report = init(root);

    expect(existsSync(join(root, ".github/workflows/openspec-matt.yml"))).toBe(false);
    expect(report.done.join("\n")).toContain("docs.yml already runs openspec-matt lint");
  });

  it("refreshes its own workflow on a re-run", () => {
    github();
    writeFileSync(join(root, ".github/workflows/openspec-matt.yml"), "old: npx openspec-matt@0 lint\n");
    init(root);

    expect(readFileSync(join(root, ".github/workflows/openspec-matt.yml"), "utf8")).not.toContain("old:");
  });
});

describe("harness selection", () => {
  const target = (lines: string) => {
    mkdirSync(join(root, "openspec"));
    mkdirSync(join(root, ".agents/skills"), { recursive: true });
    writeFileSync(join(root, ".agents/skills/.openspec-target"), lines);
  };
  const agents = (args: string[]) => args.slice(args.indexOf("-a") + 1, args.indexOf("--copy"));

  it("installs only for the harnesses OpenSpec set up", () => {
    target("claude own-files\n");
    expect(agents(mattInstallArgs(root))).toEqual(["claude-code"]);

    init(root, { ci: "none" });
    expect(existsSync(join(root, ".claude/skills/matt-bootstrap/SKILL.md"))).toBe(true);
    expect(existsSync(join(root, ".agents/skills/matt-bootstrap"))).toBe(false);
  });

  it("maps every listed OpenSpec tool to a skills CLI agent", () => {
    target("claude own-files\ncodex\ncursor\n");
    expect(agents(mattInstallArgs(root))).toEqual(["claude-code", "codex", "cursor"]);
  });

  it("follows OpenSpec's machine-wide skills when the repo has none", () => {
    mkdirSync(join(root, "openspec"));
    mkdirSync(join(home, ".agents/skills/openspec-propose"), { recursive: true });
    mkdirSync(join(home, ".claude/skills/openspec-propose"), { recursive: true });
    expect(agents(mattInstallArgs(root))).toEqual(["claude-code"]);
  });

  it("falls back to the universal .agents/skills when OpenSpec recorded no harness", () => {
    mkdirSync(join(root, "openspec"));
    expect(agents(mattInstallArgs(root))).toEqual(["codex"]);
  });

  it("lets --agents override what OpenSpec recorded", () => {
    target("claude own-files\n");
    expect(agents(mattInstallArgs(root, { agents: ["codex"] }))).toEqual(["codex"]);
  });

  it("always copies, because the skills CLI's symlinks are absolute paths", () => {
    expect(mattInstallArgs(root)).toContain("--copy");
  });
});

describe("Matt's skills", () => {
  const skills = (args: string[]) => args.slice(args.indexOf("-s") + 1, args.indexOf("-a"));

  it("installs neither implement nor diagnosing-bugs by default", () => {
    expect(MATT_SKILLS).not.toContain("implement");
    expect(MATT_SKILLS).not.toContain("diagnosing-bugs");
    expect(skills(mattInstallArgs(root))).toEqual(MATT_SKILLS);
  });

  it("skips the skills a repo replaces", () => {
    expect(skills(mattInstallArgs(root, { skip: ["tdd"] }))).toEqual(MATT_SKILLS.filter((name) => name !== "tdd"));
  });

  it("rejects a skip name it does not install", () => {
    expect(() => mattInstallArgs(root, { skip: ["implement"] })).toThrow(UsageError);
  });
});

describe("apply instructions", () => {
  for (const schema of ["matt", "matt-lite"]) {
    it(`${schema} asks for test-first work without naming a skill, and ticks on merge`, () => {
      const apply = parse(readFileSync(join(ASSETS, "schemas", schema, "schema.yaml"), "utf8")).apply.instruction.replace(/\s+/g, " ") as string;
      expect(apply).not.toContain("`tdd`");
      expect(apply).toContain("test-first");
      expect(apply).toContain("`code-review`");
      expect(apply).toMatch(/merged; without pull requests, when its review passes/);
    });
  }
});

describe("bootstrap and lintRepo", () => {
  it("creates empty specs that lint clean, and reports golden-file problems", () => {
    expect(bootstrap(root, ["checkout", "user-auth"])).toEqual(["docs/specs/checkout.md", "docs/specs/user-auth.md"]);
    expect(bootstrap(root, ["checkout"])).toEqual([]);
    expect(() => bootstrap(root, ["Bad_Name"])).toThrow(UsageError);
    expect(lintRepo(root)).toEqual([]);

    mkdirSync(join(root, "docs/adr"), { recursive: true });
    writeFileSync(join(root, "docs/adr/0001-a.md"), "# A\n");
    writeFileSync(join(root, "docs/adr/0001-b.md"), "# B\n");
    writeFileSync(join(root, "docs/specs/checkout.md"), "# Checkout\n");
    const codes = lintRepo(root).map((f) => `${f.file}:${f.code}`);
    expect(codes).toContain("docs/adr/0001-b.md:adr-duplicate-number");
    expect(codes).toContain("docs/specs/checkout.md:missing-section");
  });
});
