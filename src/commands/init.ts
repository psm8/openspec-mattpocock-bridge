import { execFileSync, execSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Scalar, parseDocument, type Document } from "yaml";
import { SPECS_DIR, UsageError } from "../change.js";

export const ASSETS = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "assets");

export const MATT_SKILLS = [
  "grilling",
  "domain-modeling",
  "to-tickets",
  "tdd",
  "code-review",
  "setup-matt-pocock-skills",
];
export const SKILLS_CLI = "skills@1.9.0";

const CONTEXT_MARKER = "This project uses openspec-matt";

export interface InitOptions extends InstallOptions {
  ci?: "github" | "gitlab" | "none";
  installMatt?: boolean;
}

export interface InstallOptions {
  /** skills CLI agent ids; default: the harnesses `openspec init` recorded. */
  agents?: string[];
  /** Matt's skills the repo replaces with its own. */
  skip?: string[];
}

/** With project-scoped skills, `openspec init` lists the harnesses it set up here, one OpenSpec tool id per line. */
const OPENSPEC_TARGET = ".agents/skills/.openspec-target";
/** With machine-wide skills, OpenSpec links its skills into Claude Code's home folder, which reads no other. */
const CLAUDE_GLOBAL_OPENSPEC = ".claude/skills/openspec-propose";
/** The skills CLI's agent for the universal .agents/skills, which most harnesses read. */
const UNIVERSAL_AGENT = "codex";

export interface InitReport {
  done: string[];
  next: string[];
}

export function init(root: string, options: InitOptions = {}): InitReport {
  if (!existsSync(join(root, "openspec"))) {
    throw new UsageError("no openspec/ directory; run 'openspec init' first so OpenSpec installs its skills for your agent");
  }
  const report: InitReport = { done: [], next: [] };

  for (const schema of ["matt", "matt-lite"]) {
    cpSync(join(ASSETS, "schemas", schema), join(root, "openspec", "schemas", schema), { recursive: true });
  }
  report.done.push("copied schemas matt and matt-lite to openspec/schemas/");

  mergeConfig(root);
  report.done.push("set openspec/config.yaml: schema matt, context, archive guidance");

  const specs = join(root, SPECS_DIR);
  if (!existsSync(specs)) {
    mkdirSync(specs, { recursive: true });
    writeFileSync(join(specs, ".gitkeep"), "");
    report.done.push(`created ${SPECS_DIR}/`);
  }

  const ci = options.ci ?? detectCi(root);
  if (ci === "github") {
    addCi(root, report, "ci/github-action.yml", ".github/workflows/openspec-matt.yml", [".github/workflows"]);
  } else if (ci === "gitlab") {
    if (addCi(root, report, "ci/gitlab-ci.yml", ".gitlab/openspec-matt.yml", [".gitlab-ci.yml", ".gitlab"])) {
      report.next.push("add to .gitlab-ci.yml:  include: { local: .gitlab/openspec-matt.yml }");
    }
  }

  const skills = skillDirs(harnesses(root, options));
  for (const dir of skills) {
    for (const file of ["SKILL.md", "TEMPLATE.md"]) copyAsset(`skills/system-design/${file}`, join(root, dir, "system-design", file));
  }
  report.done.push("added the system-design skill");

  // The bootstrap skill drafts the first living specs; once there are any, it has nothing left to do.
  const hasSpecs = readdirSync(specs).some((name) => name.endsWith(".md"));
  if (!hasSpecs) {
    for (const dir of skills) {
      copyAsset("skills/matt-bootstrap/SKILL.md", join(root, dir, "matt-bootstrap/SKILL.md"));
    }
    report.done.push("added the matt-bootstrap skill");
  }

  const install = mattInstallArgs(root, options);
  if (options.installMatt) {
    // Arguments are validated ids, run through the shell so npx's .cmd shim works on Windows.
    execSync(`npx ${install.join(" ")}`, { cwd: root, stdio: "inherit" });
    report.done.push(`installed Matt's skills (${install.slice(install.indexOf("-s") + 1, install.indexOf("-a")).join(", ")}), pinned in skills-lock.json`);
  } else {
    report.next.push(`install Matt's skills, pinned in skills-lock.json:  npx ${install.join(" ")}`);
  }
  report.next.push("run Matt's /setup-matt-pocock-skills to choose the issue tracker (writes docs/agents/issue-tracker.md)");
  if (existsSync(join(root, "CONTEXT.md")) && !existsSync(join(root, "GLOSSARY.md"))) {
    report.next.push("rename CONTEXT.md to GLOSSARY.md (Matt's current name):  git mv CONTEXT.md GLOSSARY.md");
  }
  if (!hasSpecs) {
    report.next.push("optional, for an existing codebase: ask your agent to run the matt-bootstrap skill to draft docs/specs/");
  }
  return report;
}

/**
 * The skills CLI command that installs Matt's skills for this repo's harnesses.
 * --copy: the skills CLI's symlinks are absolute paths, which break for anyone else who clones the repo.
 */
export function mattInstallArgs(root: string, options: InstallOptions = {}): string[] {
  const skip = options.skip ?? [];
  const unknown = skip.filter((name) => !MATT_SKILLS.includes(name));
  if (unknown.length) throw new UsageError(`--skip takes Matt's skills openspec-matt installs (${MATT_SKILLS.join(", ")}), not: ${unknown.join(", ")}`);
  const skills = MATT_SKILLS.filter((name) => !skip.includes(name));
  return ["-y", SKILLS_CLI, "add", "mattpocock/skills", "-s", ...skills, "-a", ...harnesses(root, options), "--copy", "-y"];
}

function harnesses(root: string, options: InstallOptions): string[] {
  if (options.agents?.length) return options.agents;
  const path = join(root, OPENSPEC_TARGET);
  const tools = existsSync(path)
    ? readFileSync(path, "utf8").split(/\r?\n/).map((line) => line.trim().split(/\s+/)[0] ?? "").filter((tool) => tool !== "")
    : [];
  if (tools.length) return tools.map((tool) => (tool === "claude" ? "claude-code" : tool));
  return existsSync(join(homedir(), CLAUDE_GLOBAL_OPENSPEC)) ? ["claude-code"] : [UNIVERSAL_AGENT];
}

/** Claude Code reads only .claude/skills; every other harness here reads the universal .agents/skills. */
function skillDirs(agents: string[]): string[] {
  const dirs = new Set(agents.map((agent) => (agent === "claude-code" ? ".claude/skills" : ".agents/skills")));
  return [...dirs];
}

function mergeConfig(root: string): void {
  const path = join(root, "openspec", "config.yaml");
  const ours = parseDocument(readFileSync(join(ASSETS, "config.snippet.yaml"), "utf8"));
  const doc: Document = parseDocument(existsSync(path) ? readFileSync(path, "utf8") : "");
  if (doc.contents === null) doc.contents = doc.createNode({}) as never;

  doc.set("schema", "matt");

  const literal = (text: string) => {
    const node = doc.createNode(text) as Scalar;
    node.type = Scalar.BLOCK_LITERAL;
    return node;
  };

  const ourContext = String(ours.get("context"));
  const existing = doc.get("context");
  if (typeof existing !== "string" || existing.trim() === "") doc.set("context", literal(ourContext));
  else if (!existing.includes(CONTEXT_MARKER)) doc.set("context", literal(`${existing.trimEnd()}\n\n${ourContext}`));

  // OpenSpec only accepts guidance as a list of strings; copy our node as-is to keep its formatting.
  doc.setIn(["operations", "archive", "guidance"], ours.getIn(["operations", "archive", "guidance"], true));
  writeFileSync(path, doc.toString({ lineWidth: 0 }));
}

/**
 * Writes our CI file, or refreshes it on a re-run, unless another CI file already runs
 * `openspec-matt lint`: a second job would only lint twice. Returns whether the file was written.
 */
function addCi(root: string, report: InitReport, asset: string, target: string, searched: string[]): boolean {
  const existing = existsSync(join(root, target))
    ? undefined
    : searched.flatMap((rel) => ciFiles(root, rel)).find((rel) => /openspec-matt(@[\w.]+)? lint/.test(readFileSync(join(root, rel), "utf8")));
  if (existing) {
    report.done.push(`skipped ${target}: ${existing.split("/").pop()} already runs openspec-matt lint`);
    return false;
  }
  copyAsset(asset, join(root, target));
  report.done.push(`added ${target} (golden-file lint)`);
  return true;
}

/** `rel` itself when it is a file, or the YAML files directly inside it when it is a directory. */
function ciFiles(root: string, rel: string): string[] {
  const path = join(root, rel);
  if (!existsSync(path)) return [];
  if (!statSync(path).isDirectory()) return [rel];
  return readdirSync(path)
    .filter((name) => /\.ya?ml$/.test(name))
    .map((name) => `${rel}/${name}`);
}

function detectCi(root: string): "github" | "gitlab" | "none" {
  if (existsSync(join(root, ".gitlab-ci.yml"))) return "gitlab";
  if (existsSync(join(root, ".github"))) return "github";
  try {
    const remote = execFileSync("git", ["remote", "get-url", "origin"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    if (remote.includes("github")) return "github";
    if (remote.includes("gitlab")) return "gitlab";
  } catch {
    // no remote
  }
  return "none";
}

function copyAsset(asset: string, target: string): void {
  mkdirSync(dirname(target), { recursive: true });
  cpSync(join(ASSETS, asset), target);
}
