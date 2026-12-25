import type { Memory } from "./store.ts";

export const overviewQuestion = /(?:有什么|有哪些|都有哪些|所有|全部).{0,5}(?:记忆|资料|笔记)|记忆概览|what (?:do you (?:remember|know about me)|memories)|memory overview/i;
const synonyms = [
  ["职业", "工作", "任职", "就职", "career", "employment", "work", "job"],
  ["项目", "projects", "project"], ["偏好", "喜欢", "preferences", "prefer"],
  ["上海", "shanghai"], ["简历", "resume"], ["mbti", "人格类型"],
];
const stop = new Set(("我有 我的 以前 什么 怎么 哪些 个人 经历 过去 做过 有过 请问 关于 请查 查询 查找 资料 请帮 是否 记忆 如何 使用 " +
  "my me what where did the do is was are have about please tell in of for used to").split(" "));

export function terms(q: string) {
  const words = [...new Intl.Segmenter("zh", { granularity: "word" }).segment(q.toLowerCase())]
    .filter(p => p.isWordLike).map(p => p.segment)
    .filter(w => (w.length > 1 || q.trim() === w) && !stop.has(w));
  if (!words.length && /^\p{Script=Han}{2,4}$/u.test(q) && !stop.has(q)) return [q];
  return [...new Set(words)].slice(0, 12);
}

export function alternatives(term: string) {
  return synonyms.find(group => group.includes(term)) ?? [term];
}

export function metadata(row: Memory) {
  return /(?:^|\/)(?:readme|index|sources?|references?|目录|索引|来源索引)\.md$/i.test(row.file ?? "") ||
    /^(?:目录|来源索引|参考资料|source index|table of contents)$/i.test(row.title ?? "") ||
    /\[[^\]]+\]\([^)]*\.md/.test(row.text);
}

// Reject unsupported Markdown references, verbatim quotations and ISO dates.
// This checks attribution, not whether an inference follows from the text.
export function supported(answer: string, rows: Memory[], listed = new Set<string>()) {
  // Protect exact references containing spaces before scanning for extra paths.
  const allowed = [...listed, ...rows.map(row => row.source)];
  const spaced = allowed.filter(p => p.includes(" ") && answer.includes("`" + p + "`"));
  for (const path of spaced) answer = answer.replaceAll("`" + path + "`", "");
  const paths = answer.match(/[\p{L}\d_./-]+\.md(?:#[\w-]+|:\d+)?/giu) ?? [];
  paths.push(...spaced);
  if (paths.some(p => !listed.has(p) && !rows.some(r => r.source === p))) return false;
  for (const match of answer.matchAll(/“([^”]+)”|「([^」]+)」|"([^"\n]+)"/g)) {
    const quote = match[1] ?? match[2] ?? match[3];
    if (!rows.some(r => r.text.includes(quote) && (!paths.length || paths.includes(r.source)))) return false;
  }
  return (answer.match(/\d{4}-\d\d-\d\d/g) ?? []).every(d =>
    rows.some(r => r.text.includes(d) || (!r.file && r.date === d)));
}
