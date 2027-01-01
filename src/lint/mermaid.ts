export interface FlowMap {
  /** Index of the line that opens the diagram. */
  line: number;
  /** Box id -> line that first names it. */
  boxes: Map<string, number>;
  clicks: Map<string, { target: string; line: number }>;
  /** Boxes marked `:::outside`: people and systems this page does not decide about. */
  outside: Set<string>;
}

const SHAPES = [/\[[^[\]]*\]/g, /\([^()]*\)/g, /\{[^{}]*\}/g];
/** An arrow or open link, with an unquoted text in its middle: `-->`, `-.->`, `==>`, `<-->`, `--x`, `-- text -->`. */
const ARROW = /(?<![-=.])[ox<]?(?:--|==|-\.)(?![-=.>]|[ox]\s)\s*[^-=.>\s][^-=.>]*?\s*(?:-{2,}|={2,}|\.+-)(?:>|[ox]?(?=\s|$))|[ox<]?(?:-{2,}|={2,}|-\.+-)(?:>|[ox](?=\s|$))?|~{3,}/g;
const NOT_BOXES = /^(flowchart|graph|subgraph|end|direction|classDef|class|style|linkStyle|accTitle|accDescr|title)\b/;

/**
 * Boxes and links of the Mermaid flowcharts in a page. It reads ids only, not layout, so that the
 * package needs no Mermaid; the map's syntax itself is checked by whatever draws it.
 */
export function parseMaps(lines: string[]): FlowMap[] {
  const maps: FlowMap[] = [];
  let map: FlowMap | undefined;
  const groups = new Set<string>();
  const closeMap = () => {
    for (const group of groups) map?.boxes.delete(group); // an arrow may name a group, which is no box
    groups.clear();
    map = undefined;
  };
  lines.forEach((raw, index) => {
    if (!map) {
      if (/^\s*```mermaid\s*$/.test(raw) && /^\s*(flowchart|graph)\b/.test(firstStatement(lines, index + 1))) {
        map = { line: index, boxes: new Map(), clicks: new Map(), outside: new Set() };
        maps.push(map);
      }
      return;
    }
    if (/^\s*```\s*$/.test(raw)) return closeMap();
    const line = raw.trim();
    const click = /^click\s+(\S+)\s+(?:href\s+)?"([^"]*)"/.exec(line);
    if (click) {
      map.clicks.set(click[1]!, { target: click[2]!, line: index });
      return;
    }
    const group = /^subgraph\s+([\p{L}\p{N}_-]+)/u.exec(line);
    if (group) groups.add(group[1]!);
    if (line.startsWith("%%") || line.startsWith("click ") || NOT_BOXES.test(line)) return;
    for (const { id, outside } of boxesIn(line)) {
      if (!map.boxes.has(id)) map.boxes.set(id, index);
      if (outside) map.outside.add(id);
    }
  });
  closeMap();
  return maps;
}

function firstStatement(lines: string[], from: number): string {
  return lines.slice(from).find((l) => l.trim() !== "" && !l.trim().startsWith("%%")) ?? "";
}

function boxesIn(statement: string): { id: string; outside: boolean }[] {
  let rest = statement
    .replace(/"[^"]*"/g, "")
    .replace(/\|[^|]*\|/g, " ")
    .replace(/@\{[^}]*\}/g, "")
    .replace(/(^|\s)[\w-]+@(?=[-=.~<ox])/g, "$1") // the name of an arrow: a e1@--> b
    .replace(/([\p{L}\p{N}_])>[^\]]*\]/gu, "$1"); // the flag shape: a>text]
  for (let before = ""; before !== rest; ) {
    before = rest;
    for (const shape of SHAPES) rest = rest.replace(shape, "");
  }
  return rest
    .replace(ARROW, " & ")
    .split(/[&;]/)
    .map((box) => box.trim().split(":::"))
    .filter(([id]) => /^[\p{L}\p{N}_][\p{L}\p{N}_.-]*$/u.test(id!))
    .map(([id, style]) => ({ id: id!, outside: style === "outside" }));
}
