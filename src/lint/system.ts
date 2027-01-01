import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { git } from "../git.js";
import { headings, splitLines, type Heading } from "../markdown.js";
import type { Finding } from "./finding.js";
import { parseMaps } from "./mermaid.js";

export const SYSTEM_PAGE = "docs/system.md";

const PROMISES = "What it promises";
const MAP = "Map";
const PARTS = "Decisions by part";
/** Section -> whether the page must have it, in page order. */
const SECTIONS = new Map([
  ["What it does", true],
  [PROMISES, true],
  [MAP, true],
  [PARTS, true],
  ["Next shape", false],
  ["Decisions without a home", false],
]);
const LINK = /\[(?:[^\]\\]|\\.)*\]\(\s*<?([^)\s>]+)>?[^)]*\)/g;
const DECISION = /(^|\/)(adr|specs)\/[^/]+\.md(#|$)/;

/** The page's format, its links into this repo, and that map, parts and ADRs match. Silent without a page. */
export function lintSystemPage(root: string): Finding[] {
  const path = join(root, SYSTEM_PAGE);
  if (!existsSync(path)) return [];
  const text = readFileSync(path, "utf8");
  const lines = splitLines(text);
  const all = headings(lines);
  const findings: Finding[] = [];
  const error = (code: string, line: number, message: string) =>
    findings.push({ severity: "error", code, file: SYSTEM_PAGE, line: line + 1, message });

  lintSections(all, lines, error);
  lintPromises(all, lines, error);
  lintMaps(all, lines, originRepo(root), error);

  const linked = new Set<string>();
  proseLines(lines).forEach(({ text: line, index }) => {
    for (const [, target] of line.matchAll(LINK)) {
      if (/^[a-z][a-z0-9+.-]*:/i.test(target!)) continue;
      const [file, anchor] = decodeURI(target!).split("#") as [string, string?];
      const full = file ? join(dirname(path), file) : path;
      if (!existsSync(full)) {
        error("system-dead-link", index, `'${target}' does not exist`);
        continue;
      }
      linked.add(relative(root, full).replaceAll("\\", "/"));
      if (anchor && full.endsWith(".md") && !anchors(headings(splitLines(readFileSync(full, "utf8")))).has(anchor)) {
        error("system-dead-link", index, `'${target}': no such heading`);
      }
    }
  });
  for (const adr of currentAdrs(root)) {
    if (!linked.has(adr)) error("system-adr-unlinked", 0, `${adr} is not linked; add it under the part it decides about in '## ${PARTS}'`);
  }
  return findings.sort((a, b) => a.line - b.line);
}

type Report = (code: string, line: number, message: string) => void;

function lintSections(all: Heading[], lines: string[], error: Report): void {
  const titles = all.filter((h) => h.level === 1);
  if (titles.length !== 1 || titles[0]!.line !== lines.findIndex((l) => l.trim() !== "")) {
    error("system-title", titles[0]?.line ?? 0, "the page starts with exactly one '# <System>' title");
  }
  const names = [...SECTIONS.keys()];
  const seen = new Set<string>();
  let last = -1;
  for (const h of all.filter((x) => x.level === 2)) {
    const position = names.indexOf(h.text);
    if (position < 0) error("system-section", h.line, `unknown section '## ${h.text}'; allowed: ${names.join(", ")}`);
    else if (seen.has(h.text)) error("system-section", h.line, `section '## ${h.text}' appears more than once`);
    else if (position < last) error("system-section", h.line, `sections must follow the order: ${names.join(", ")}`);
    seen.add(h.text);
    last = Math.max(last, position);
  }
  for (const [name, required] of SECTIONS) {
    if (required && !seen.has(name)) error("system-section", 0, `missing section '## ${name}'`);
  }
}

function lintPromises(all: Heading[], lines: string[], error: Report): void {
  const [start, end] = range(all, lines, PROMISES);
  const rows = lines.slice(start, end).flatMap((line, i) => (/^\s*\|/.test(line) ? [{ line, index: start + i }] : []));
  const promises = rows.slice(2); // after the header and the |---| row
  if (start < end && promises.length === 0) error("system-promise", start - 1, `'## ${PROMISES}' needs a table with at least one promise`);
  for (const { line, index } of promises) {
    if (![...line.matchAll(LINK)].some(([, target]) => DECISION.test(target!))) {
      error("system-promise", index, "a promise links the ADR or spec that decided it");
    }
  }
}

/** Every box opens a part, and every part is a box on some map. */
function lintMaps(all: Heading[], lines: string[], ownRepo: string | undefined, error: Report): void {
  const [start, end] = range(all, lines, PARTS);
  const parts = all.filter((h) => h.level > 2 && h.line >= start && h.line < end);
  const partAt = new Map([...anchors(all)].filter(([, h]) => parts.includes(h)));
  const maps = parseMaps(lines);
  const [mapStart, mapEnd] = range(all, lines, MAP);
  if (mapStart < mapEnd && !maps.some((m) => m.line >= mapStart && m.line < mapEnd)) {
    error("system-map", mapStart - 1, `'## ${MAP}' needs a mermaid flowchart`);
  }

  const opened = new Set<Heading>();
  for (const map of maps) {
    for (const [box, line] of map.boxes) {
      const click = map.clicks.get(box);
      if (!click) {
        if (map.outside.has(box)) continue;
        error("system-box", line, `box '${box}' opens nothing; add 'click ${box} "<address of this page>#<part>"', or mark it ':::outside' when it is no part of the system`);
        continue;
      }
      const anchor = ownAnchor(click.target, ownRepo);
      if (anchor === undefined) continue; // another system's page, or any other web page
      const part = partAt.get(anchor);
      if (part) opened.add(part);
      else error("system-box", click.line, `box '${box}' opens '#${anchor}', which is no heading under '## ${PARTS}'`);
    }
    for (const [box, { line }] of map.clicks) {
      if (!map.boxes.has(box)) error("system-box", line, `click names '${box}', which is no box on this map`);
    }
  }
  for (const part of parts) {
    if (!opened.has(part)) error("system-part", part.line, `no box opens '${part.text}'; add it to a map or remove the heading`);
  }
}

/** The heading a click opens on this page, or undefined when it leads elsewhere. */
function ownAnchor(target: string, ownRepo: string | undefined): string | undefined {
  const [address, anchor = ""] = target.split("#") as [string, string?];
  if (address === "" || address === "system.md") return anchor;
  const repo = /^https?:\/\/[^/]+\/(.+?)\/(?:-\/)?blob\/.+\/system\.md$/.exec(address)?.[1];
  if (repo === undefined) return undefined;
  return ownRepo === undefined || repo.toLowerCase() === ownRepo.toLowerCase() ? anchor : undefined;
}

/** "owner/name" of origin, so a link to another system's page is not taken for this one. */
function originRepo(root: string): string | undefined {
  try {
    const address = git(root, "remote", "get-url", "origin").replace(/\/?$/, "").replace(/\.git$/, "");
    return /^(?:\w+:\/\/[^/]+\/|[^/]*:)(.+)$/.exec(address)?.[1];
  } catch {
    return undefined;
  }
}

/** ADRs in force: without the 0000 template and superseded ones. */
function currentAdrs(root: string): string[] {
  const dir = join(root, "docs/adr");
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => /^\d{4}-.+\.md$/.test(name) && !name.startsWith("0000-"))
    .filter((name) => !/^\W*status\W+superseded/im.test(readFileSync(join(dir, name), "utf8")))
    .sort()
    .map((name) => `docs/adr/${name}`);
}

/** Lines of a level 2 section, heading excluded; empty when it is missing. */
function range(all: Heading[], lines: string[], name: string): [number, number] {
  const head = all.find((h) => h.level === 2 && h.text === name);
  if (!head) return [0, 0];
  return [head.line + 1, all.find((h) => h.level <= 2 && h.line > head.line)?.line ?? lines.length];
}

/** GitHub's heading anchors. */
function anchors(all: Heading[]): Map<string, Heading> {
  const found = new Map<string, Heading>();
  for (const h of all) {
    const text = h.text.replace(LINK, (link) => link.slice(1, link.indexOf("](")));
    const slug = text.toLowerCase().replace(/[^\p{L}\p{M}\p{N}\p{Pc}\s-]/gu, "").trim().replace(/\s/g, "-");
    let unique = slug;
    for (let n = 1; found.has(unique); n++) unique = `${slug}-${n}`;
    found.set(unique, h);
  }
  return found;
}

/** Lines outside fenced code, with inline code blanked. */
function proseLines(lines: string[]): { text: string; index: number }[] {
  let fenced = false;
  return lines.flatMap((line, index) => {
    if (/^\s*(```|~~~)/.test(line)) {
      fenced = !fenced;
      return [];
    }
    return fenced ? [] : [{ text: line.replace(/`[^`]*`/g, ""), index }];
  });
}
