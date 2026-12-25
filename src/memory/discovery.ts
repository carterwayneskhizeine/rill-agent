import type { Memory } from "./store.ts";
import { amounts, balanceQuery } from "./balance.ts";

export const overviewQuestion = /(?:有什么|有哪些|都有哪些|所有|全部).{0,5}(?:记忆|资料|笔记)|记忆概览|what (?:do you (?:remember|know about me)|memories)|memory overview/i;
export const identityQuestion = /我是谁|我叫什么|我的(?:名字|姓名|昵称)|\bwho am i\b|\bwhat(?:'s| is) my name\b/i;

// Only the current prompt can opt into retrieval. Keep explicit edits and
// short topic lookups available even when the prompt is not a question.
export function intent(prompt: string, project = false) {
  if (overviewQuestion.test(prompt)) return "overview";
  // A question about a write or a quoted command is not permission to act.
  const command = prompt.trim().replace(/^(?:请(?:帮我)?|帮我|please\s+)\s*/i, "");
  if (!/[?？]|(?:吗|么)[。！!]*$/u.test(command)) {
    if (/^(?:记住|保存这条记忆|remember\s|save (?:this|a) (?:note|memory)\b)/i.test(command)) return "remember";
    if (/^(?:更正|更新记忆|修改记忆)/.test(command)) return "update";
    if (/^(?:update|correct)\s/i.test(command)) {
      // In a project, "Update resume.txt" is an ordinary Pi request.
      if (!project || /^(?:update|correct)\s+(?:(?:the|my|this)\s+)?(?:memory|note)(?:\s|$)/i.test(command)) return "update";
      return "chat";
    }
    if (/^(?:忘记|删除(?:这条|那条|记忆|记录)|forget\s|delete (?:this|the) (?:note|memory)\b)/i.test(command)) return "forget";
  }
  if (identityQuestion.test(prompt) || balanceQuery(prompt)) return "fact";
  if (/^(?:我是|我叫|my name is )[^，。！？?\n]{1,40}[。！!]?$/i.test(command)) return "introduction";
  const question = /[?？]|什么|哪些|谁|哪儿|哪里|多少|请问|介绍|说说|告诉我|\b(?:what|where|who|which|when|tell|list|describe)\b/i.test(prompt);
  if (/查阅|查资料|展开.{0,8}(?:项目|主题|记录|资料)|列目录|查询|查一下|搜一下|搜索记忆|回忆|笔记|档案|简历|\b(?:recall|lookup|look up|search my|memory|mbti)\b/i.test(prompt) ||
      question && /我的|我以前|我有|我曾|我是谁|我叫|我喜欢|我在.+(?:做|工作)|我(?:做过|去过|用过|读过|住过|参加过)|\b(?:my|about me|who am i|(?:did|do|would|was) i)\b/i.test(prompt)) return "fact";
  return "chat";
}

const synonyms = [
  ["姓名", "名字", "我叫", "别名", "昵称", "称呼", "name", "nickname"],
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

// Validate a citation against the passages on its line. Quotation marks
// alone also delimit topic names, examples and ordinary conversation.
export function supported(answer: string, rows: Memory[], listed = new Set<string>()) {
  const allowed = [...listed, ...rows.map(row => row.source)];
  const spaced = allowed.filter(p => p.includes(" ") && answer.includes("`" + p + "`"));
  for (const path of spaced) answer = answer.replaceAll("`" + path + "`", "");
  const paths = answer.match(/[\p{L}\d_./-]+\.md(?:#[\w-]+|:\d+)?/giu) ?? [];
  paths.push(...spaced);
  if (paths.some(p => !allowed.includes(p))) return false;
  if (listed.size) return true;
  const cited = paths.length ? rows.filter(r => paths.includes(r.source)) : rows;
  const verbatim = /原文|原话|写道|逐字|verbatim|direct quote|\breads\b/i.test(answer);
  if (!paths.length && !verbatim && !/据记忆|记忆[中里]|记录显示|according to (?:my |the )?(?:memory|records)/i.test(answer)) return true;
  if (verbatim || paths.length) {
    for (const match of answer.matchAll(/“([^”]+)”|「([^」]+)」|"([^"\n]+)"/g)) {
      if (!cited.some(r => r.text.includes(match[1] ?? match[2] ?? match[3]))) return false;
    }
  }
  const dates = answer.match(/\d{4}-\d\d-\d\d/g) ?? [];
  const hasDate = (r: Memory, d: string) => r.text.includes(d) || (!r.file && r.date === d);
  if (!dates.every(d => cited.some(r => hasDate(r, d)))) return false;
  // A date in one record and an amount in another cannot establish a dated total.
  return !paths.length || amounts(answer).every(amount =>
    cited.some(r => amounts(r.text).includes(amount) && dates.every(d => hasDate(r, d))));
}

// The terminal defaults to Pi work with on-demand recall. Only standalone
// personal questions get automatic excerpts and memory-specific reply checks.
export function terminalIntent(prompt: string) {
  const text = prompt.trim().replace(/^(?:请(?:帮我)?|帮我|please\s+)\s*/i, "");
  if (!/[?？]|(?:吗|么)[。！!]*$/u.test(text)) {
    if (/^(?:记住|remember)[：:]\s*\S/i.test(text)) return "remember";
    if (/^(?:更新记忆|更正记忆|update memory|correct memory)[：:]\s*\S/i.test(text)) return "update";
    if (/^(?:忘记|删除记忆|forget)[：:]\s*\S/i.test(text)) return "forget";
  }
  if (/^(?:你(?:都)?有(?:什么|哪些)记忆|记忆概览|what do you remember(?: about me)?|memory overview)[?？。!]*$/i.test(text)) return "overview";
  if (balanceQuery(text) || /^(?:我是谁|我叫什么(?:名字)?|who am i)[?？。!]*$/i.test(text)) return "fact";
  if (/^我的[^，。！？?\n]*(?:姓名|名字|昵称|mbti|职业经历|个人项目|偏好|排版|样式)(?:是什么|有哪些)[?？。]?$/i.test(text)) return "fact";
  if (/^(?:what(?:'s| is| are) my (?:[^,;.!?\n]+ )?(?:name|mbti|preferences?|layout|job|career|projects)|where did i work)[?？.]?$/i.test(text)) return "fact";
  return "work";
}
