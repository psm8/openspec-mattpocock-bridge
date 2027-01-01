import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parseMaps } from "../../src/lint/mermaid.js";
import { lintSystemPage } from "../../src/lint/system.js";

let root: string;
const write = (rel: string, text: string) => {
  mkdirSync(dirname(join(root, rel)), { recursive: true });
  writeFileSync(join(root, rel), text);
};
const HOME = "https://github.com/acme/shop/blob/main/docs/system.md";

const page = `# Shop

Sells things.

## What it does

- Checkout: [checkout](specs/checkout.md#solution)

## What it promises

| Promise | Decided in | Checked by |
|---|---|---|
| Pays within 5 s | [ADR-0001](adr/0001-pay-first.md) | unproven |

Core entities: Cart, see the [glossary](../GLOSSARY.md).

## Map

\`\`\`mermaid
flowchart TB
  buyer(["Buyer"]):::outside
  web["<b>Web shop</b><br>takes orders"]
  buyer -->|"buys (online)"| web
  web --> pay[("<b>Payments</b>")]
  click web "${HOME}#web-shop"
  click pay "${HOME}#payments"
  classDef outside stroke-dasharray: 4 4
\`\`\`

## Decisions by part

### Web shop

- None written down.

\`\`\`mermaid
flowchart TB
  cart --> pay["Payments"]
  click cart "${HOME}#cart"
  click pay "${HOME}#payments"
\`\`\`

#### Cart

- None written down.

### Payments

- [Pay first](adr/0001-pay-first.md): one charge per order.
`;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "openspec-matt-system-"));
  write("GLOSSARY.md", "# Shop\n");
  write("docs/specs/checkout.md", "# Checkout\n\n## Solution\n");
  write("docs/adr/0000-template.md", "# Title\n");
  write("docs/adr/0001-pay-first.md", "# Pay first\n");
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

/** Findings for the good page with one thing changed. */
const lintWith = (from: string | RegExp, to: string) => {
  const changed = page.replace(from, to);
  expect(changed).not.toBe(page);
  write("docs/system.md", changed);
  return lintSystemPage(root).map((f) => `${f.code}: ${f.message}`);
};

describe("lintSystemPage", () => {
  it("says nothing without a page, and accepts a complete one", () => {
    expect(lintSystemPage(root)).toEqual([]);
    write("docs/system.md", page);
    expect(lintSystemPage(root)).toEqual([]);
  });

  it("wants the template's sections, once and in order", () => {
    expect(lintWith("## What it does", "## Features")).toEqual([
      expect.stringContaining("missing section '## What it does'"),
      expect.stringContaining("unknown section '## Features'"),
    ]);
    expect(lintWith("## What it does", "## Next shape\n\n## What it does")).toContainEqual(expect.stringContaining("follow the order"));
    expect(lintWith("## Map", "## What it does\n\n## Map")).toEqual([expect.stringContaining("appears more than once")]);
    expect(lintWith("# Shop\n", "")).toEqual([expect.stringContaining("system-title")]);
  });

  it("wants a deciding ADR or spec behind every promise", () => {
    expect(lintWith("| [ADR-0001](adr/0001-pay-first.md) |", "| [the glossary](../GLOSSARY.md) |")).toEqual([expect.stringContaining("system-promise")]);
    expect(lintWith("[ADR-0001](adr/0001-pay-first.md)", "[x](https://github.com/acme/app/blob/main/docs/specs/pay.md#a)")).toEqual([]);
    expect(lintWith(/\| Pays.*\n/, "")).toEqual([expect.stringContaining("at least one promise")]);
  });

  it("wants every box to open a part, unless it is outside the system", () => {
    expect(lintWith(":::outside", "")).toEqual([expect.stringContaining("box 'buyer' opens nothing")]);
    expect(lintWith("#web-shop", "#webshop")).toEqual([
      expect.stringContaining("opens '#webshop'"),
      expect.stringContaining("no box opens 'Web shop'"),
    ]);
    expect(lintWith("click web ", "click wbe ")).toContainEqual(expect.stringContaining("click names 'wbe'"));
    expect(lintWith("```mermaid\nflowchart TB\n  buyer", "```text\nflowchart TB\n  buyer")).toContainEqual(expect.stringContaining("needs a mermaid flowchart"));
  });

  it("wants a box for every part, also for the inner ones", () => {
    expect(lintWith("### Payments", "### Stock\n\n### Payments")).toEqual([expect.stringContaining("no box opens 'Stock'")]);
    expect(lintWith("#### Cart", "#### Prices\n\n#### Cart")).toEqual([expect.stringContaining("no box opens 'Prices'")]);
  });

  it("does not take a link to another system's page for its own", () => {
    execFileSync("git", ["init", "-q"], { cwd: root });
    execFileSync("git", ["remote", "add", "origin", "git@github.com:acme/shop.git"], { cwd: root });
    const box = (repo: string) => lintWith("  buyer -->|", `  other --> web\n  click other "https://github.com/acme/${repo}/blob/main/docs/system.md#x"\n  buyer -->|`);
    expect(box("bank")).toEqual([]);
    expect(box("shop")).toEqual([expect.stringContaining("opens '#x'")]);
  });

  it("reports dead links to files and headings", () => {
    expect(lintWith("checkout.md#solution", "basket.md")).toEqual([expect.stringContaining("'specs/basket.md' does not exist")]);
    expect(lintWith("#solution", "#problem")).toEqual([expect.stringContaining("no such heading")]);
  });

  it("wants every ADR in force linked", () => {
    write("docs/adr/0002-stock.md", "# Stock\n");
    write("docs/adr/0003-old.md", "---\nstatus: superseded by ADR-0002\n---\n\n# Old\n");
    write("docs/system.md", page);
    expect(lintSystemPage(root)).toMatchObject([{ code: "system-adr-unlinked", message: expect.stringContaining("docs/adr/0002-stock.md") }]);
  });
});

describe("parseMaps", () => {
  const boxes = (...statements: string[]) => [...parseMaps(["```mermaid", "flowchart LR", ...statements, "```"])[0]!.boxes.keys()].sort();

  it.each([
    ["chains and lists", "a --> b & c --> d", ["a", "b", "c", "d"]],
    ["arrow kinds", "a -.-> b ==> c --- d <--> e --x f ~~~ g", ["a", "b", "c", "d", "e", "f", "g"]],
    ["text on arrows", 'a -- sends it --> b -->|"x --> y"| c -. maybe .-> d', ["a", "b", "c", "d"]],
    ["shapes", 'a["x & y (z)"] --> b[(db)] --> c{{hex}} --> d(["s"]) --> e((o))', ["a", "b", "c", "d", "e"]],
    ["quoted text with brackets and separators", 'a["1) cart & [stock]; x"] --> b', ["a", "b"]],
    ["rare spellings", "a--text-->b e1@--> c>flag] --- d --> f", ["a", "b", "c", "d", "f"]],
    ["ids with dashes", "web-shop-->pay", ["pay", "web-shop"]],
  ])("reads %s", (_name, statement, expected) => {
    expect(boxes(statement)).toEqual(expected);
  });

  it("leaves out groups, styles and comments", () => {
    expect(boxes("%% note --> x", "subgraph cloud [Our cloud]", "direction TB", "a --> b", "end", "c --> cloud", "class a big", "style b fill:#fff")).toEqual(["a", "b", "c"]);
  });
});
