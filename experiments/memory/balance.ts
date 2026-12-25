import type { Memory } from "./store.ts";

// Only handle an unqualified savings total or a total on one exact date.
// Leave account names, other financial questions and histories to lexical search.
const date = /\d{4}-\d{2}-\d{2}/;
const total = /存款总额|存款合计|存款余额|余额合计|总余额/;
const amount = /[+-]?\d[\d,]*(?:\.\d+)?\s*元/g;

export function amounts(text: string) {
  return (text.match(amount) ?? []).map(value => value.replace(/\s/g, ""));
}

export function balanceQuery(prompt: string) {
  const day = prompt.match(date)?.[0];
  const subject = prompt.replace(date, "").replace(/现在|目前|当前|最新|多少|请问|[我的在有是？?\s]/g, "");
  if (subject === "存款" || subject.match(total)?.[0] === subject) return { day };
}

// Return the labelled line with its parent passage's revision. A topic's
// file modification date says nothing about the balance on that day.
export function balances(rows: Iterable<Memory>, scope: string | undefined, day?: string) {
  const matches: { day: string; row: Memory }[] = [];
  const today = new Date().toISOString().slice(0, 10);
  for (const row of rows) {
    if (scope !== undefined && row.scope !== scope) continue;
    const lines = row.text.split("\n");
    const headings = lines.splice(0, row.headingLines ?? 0);
    const heading = headings.findLast(line => date.test(line));
    for (const [index, line] of lines.entries()) {
      const label = line.match(total);
      if (!label || amounts(line).length !== 1) continue;
      // Do not turn a qualified label such as 贷款余额合计 into savings.
      const prefix = line.slice(0, label.index).replace(date, "").trim();
      if (!/^[|\s]*(?:我的)?$/.test(prefix)) continue;
      const inline = line.match(date)?.[0];
      const when = inline ?? heading?.match(date)?.[0] ?? (row.file ? undefined : row.date);
      if (!when || (day ? when !== day : when > today)) continue;
      if (!Number.isFinite(Date.parse(when)) || new Date(when).toISOString().slice(0, 10) !== when) continue;
      const source = row.file ? row.source.replace(/#L(\d+)$/, (_, n) => "#L" + (Number(n) + index)) : row.source;
      const text = !inline && heading ? heading + "\n" + line : line;
      matches.push({ day: when, row: { ...row, source, text } });
    }
  }
  matches.sort((a, b) => b.day.localeCompare(a.day));
  return matches.filter(m => m.day === matches[0].day).slice(0, 5).map(m => m.row);
}
