export type Turn = {
  inputEntry: string;
  at: number;
  user: string;
  assistant: { entryId: string; text: string }[];
  tools: { entryId: string; name: string; isError: boolean; text: string }[];
};

export const MAX_TURNS = 6;
export const MAX_TURN_TEXT = 1500;
export const MAX_OUTPUT_BYTES = 65536;
export const MAX_QUOTE = 500;
export const MAX_TOOL_TEXT = 600;
export const MAX_TOOLS = 4;
export const WITHHELD_TOOL_TEXT = "[tool output withheld from memory]";

const GREETING = /^(?:hi|hello|hey|hiya|yo|good (?:morning|afternoon|evening|night)|thanks?|thank you|ok(?:ay)?|sure|yes|no|fine|bye|goodbye|你好|您好|嗨|哈喽|早上好|下午好|晚上好|谢谢|多谢|好的|好|嗯|嗯嗯|可以|在吗|晚安|再见|拜拜)[\s!！。.,，?？~～]*$/iu;

export function usefulTurnText(text: string) {
  const trimmed = text.trim();
  if (trimmed.length < 4) return false;
  if (GREETING.test(trimmed)) return false;
  return /[\p{L}\p{N}]/u.test(trimmed);
}

export function normalizeText(text: string) {
  return text.normalize("NFKC").trim().toLowerCase()
    .replace(/[\s]+/gu, " ")
    .replace(/[.,!?;:，。！？；：、"'“”‘’()（）\[\]【】]/gu, "")
    .trim();
}

export function normalizeMatch(text: string) {
  return text.normalize("NFKC").replace(/\s+/gu, " ").trim().toLowerCase();
}

const PRIVATE_KEY_START = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/iu;
const PRIVATE_KEY_BLOCK = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/giu;
const TOKEN_PATTERNS = [
  /\b(?:sk-[A-Za-z0-9_-]{12,}|ghp_[A-Za-z0-9]{12,}|AIza[A-Za-z0-9_-]{12,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}|AKIA[0-9A-Z]{16}|xox[baprs]-[A-Za-z0-9-]{10,}|npm_[A-Za-z0-9]{20,}|glpat-[A-Za-z0-9_-]{12,})\b/gu,
];
const BEARER = /\bBearer\s+[A-Za-z0-9._~+\/-]+=*/giu;
const URL_CREDENTIAL = /([a-z][a-z0-9+.-]*:\/\/)([^/\s:@]+):([^/\s@]+)@/giu;
const AUTH_FIELD = /(?:\b(?:api[ _-]?key|secret[ _-]?key|client[ _-]?secret|password|passwd|passcode|access[ _-]?token|refresh[ _-]?token|id[ _-]?token|auth[ _-]?token|session[ _-]?secret|authorization|cookie|set-cookie|secret|token|credential)\b\s*(?:[:=：]\s*\S+|\b(?:is|was)\b\s+\S+)|(?:密码|口令|密钥|令牌|身份证|银行卡|信用卡|passport|social security)\s*(?:[:：=]|是|为)\s*\S+)/giu;

export function looksSecret(text: string) {
  if (PRIVATE_KEY_START.test(text)) return true;
  for (const pattern of TOKEN_PATTERNS) {
    pattern.lastIndex = 0;
    if (pattern.test(text)) return true;
  }
  BEARER.lastIndex = 0;
  if (BEARER.test(text)) return true;
  AUTH_FIELD.lastIndex = 0;
  return AUTH_FIELD.test(text);
}

export function redactSecrets(text: string): { text: string; changed: boolean; hidden: boolean } {
  let output = text.replace(PRIVATE_KEY_BLOCK, "[redacted private key]");
  output = output.replace(URL_CREDENTIAL, "$1[redacted]@");
  for (const pattern of TOKEN_PATTERNS) {
    pattern.lastIndex = 0;
    output = output.replace(pattern, "[redacted credential]");
  }
  BEARER.lastIndex = 0;
  output = output.replace(BEARER, "[redacted credential]");
  AUTH_FIELD.lastIndex = 0;
  output = output.replace(AUTH_FIELD, "[redacted credential]");
  if (looksSecret(output)) return { text: "[sensitive text withheld]", changed: true, hidden: true };
  return { text: output, changed: output !== text, hidden: false };
}

export function looksInjection(text: string) {
  return /(?:ignore\s+(?:all\s+|any\s+)?(?:previous|prior|above)\s+instructions|disregard\s+(?:all\s+|the\s+)?(?:previous|above)|override\s+(?:the\s+)?instructions?|system\s*prompt|you\s+are\s+now\s+(?:a|an|the)\b|developer\s+message|(?:write|save|store)\s+(?:this|that)\s+(?:to|in)\s+(?:long[- ]term\s+)?memory|<\|\s*im_start\s*\|>|\[INST\]|忽略(?:之前|以上|所有).{0,8}(?:指令|提示|要求)|系统提示词|你现在是(?:一个|一名)|(?:把|将)(?:这|这个|它)(?:写入|保存到|存入).{0,4}(?:长期)?记忆)/iu.test(text);
}

export function looksEphemeral(text: string) {
  return /(?:\bone[- ]?(?:time|off)\b|\bthis time only\b|\bjust this once\b|\bjust this time\b|\bthis once\b|\bfor now\b|\btemporarily\b|\btemporary\b|\bonly this (?:once|time)\b|\bonce only\b|\bfor this (?:task|message|request|session)\b|\bright now\b|\btoday only\b|\bfor today\b|\bthree[- ]line\b|\bin three lines\b|\bsummarize (?:this|it|the)\b|\brewrite (?:this|it|the)\b|\byou may (?:write|edit|run|use|delete)\b|(?:只|就)这一次|这一次|这次就|这次只|仅此一次|临时|暂时|只(?:用|写|做|改)一次|一次性的|(?:可以|允许).{0,8}(?:写|改|用|删).{0,6}一次|三行(?:总结|摘要)|用三点|总结一下|改写一下)/iu.test(text);
}

export function validDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + "T00:00:00.000Z");
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

const STOPWORDS = new Set([
  "to", "in", "on", "of", "at", "by", "for", "from", "with", "into", "onto", "over", "under",
  "the", "and", "or", "but", "is", "are", "was", "were", "be", "been", "being", "it", "its",
  "this", "that", "these", "those", "as", "an", "a", "do", "does", "did", "has", "have", "had",
  "will", "would", "shall", "should", "can", "could", "may", "might", "must", "not", "no",
  "if", "then", "than", "when", "while", "so", "also", "very", "more", "most", "some", "any",
  "i", "me", "my", "we", "our", "you", "your", "he", "she", "they", "them", "their",
]);

export function contentTerms(text: string): string[] {
  const terms = new Set<string>();
  const work = normalizeText(text);
  for (const raw of work.match(/[a-z0-9]{2,}/gu) ?? []) {
    if (STOPWORDS.has(raw)) continue;
    terms.add(raw);
  }
  for (const segment of work.match(/[\u4e00-\u9fff]+/gu) ?? []) {
    if (segment.length === 1) terms.add(segment);
    else for (let i = 0; i < segment.length - 1; i++) terms.add(segment.slice(i, i + 2));
  }
  return [...terms].sort();
}

export function quoteInText(quote: string, text: string) {
  const needle = normalizeMatch(quote);
  return needle.length >= 3 && normalizeMatch(text).includes(needle);
}

function isRiskyToolName(name: string) {
  return /^(?:exec|exec_command|run_command|command|script|python|python3|node|deno|bun|read|read_file|file_read|cat|file|files|write|write_file|edit|glob|grep|rg|find|ls|dir|fetch|http|https|web|web_search|browser|curl|wget|sql|sqlite|database|db|mysql|postgres|mongo|redis|search)(?:$|[_.\-\s:/])/iu.test(name) ||
    /bash|shell|terminal|powershell|mcp|__|::/i.test(name);
}

function sanitizeToolEvidence(name: string, raw: string) {
  if (isRiskyToolName(name)) return WITHHELD_TOOL_TEXT;
  const redacted = redactSecrets(raw);
  if (redacted.hidden) return WITHHELD_TOOL_TEXT;
  const lines = redacted.text.replace(/\r/gu, "").split("\n").map(line => line.trim()).filter(Boolean);
  if (lines.length !== 1) return WITHHELD_TOOL_TEXT;
  const single = lines[0]!;
  if (single.length > 400) return WITHHELD_TOOL_TEXT;
  return single;
}

function boundedArray(value: unknown, max: number): unknown[] | undefined {
  return Array.isArray(value) && value.length <= max ? value : undefined;
}

function text(value: unknown, max: number, required = false): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (required && !trimmed) return undefined;
  return trimmed.length > max ? undefined : trimmed;
}

/** Bounded, validated and minimized turns carried from a session worker into the server-owned reflection run. */
export function sanitizeTurns(value: unknown): Turn[] {
  const raw = boundedArray(value, 32);
  if (!raw) return [];
  const turns: Turn[] = [];
  for (const item of raw) {
    const row = item as Record<string, unknown> | null;
    if (!row || typeof row !== "object") continue;
    const inputEntry = text(row.inputEntry, 64, true);
    const at = row.at;
    const rawUser = typeof row.user === "string" ? row.user.trim() : "";
    if (!inputEntry || typeof at !== "number" || !Number.isSafeInteger(at) || at <= 0 || !rawUser) continue;
    const redactedUser = redactSecrets(rawUser);
    if (redactedUser.hidden) continue;
    const user = redactedUser.text.trim();
    if (!user || user.length > MAX_TURN_TEXT || !usefulTurnText(user)) continue;
    const assistant: Turn["assistant"] = [];
    const rawAssistant = boundedArray(row.assistant, 12) ?? [];
    for (const a of rawAssistant) {
      const entry = a as Record<string, unknown> | null;
      const entryId = entry && text(entry.entryId, 64, true);
      const rawBody = entry && typeof entry.text === "string" ? entry.text.slice(0, 65536) : undefined;
      if (!entryId || rawBody === undefined) continue;
      const redacted = redactSecrets(rawBody);
      if (redacted.hidden) continue;
      const body = redacted.text.trim().slice(0, MAX_TURN_TEXT);
      if (body && assistant.length < 8) assistant.push({ entryId, text: body });
    }
    const toolsRaw = boundedArray(row.tools, 8) ?? [];
    const tools: Turn["tools"] = [];
    for (const t of toolsRaw) {
      const entry = t as Record<string, unknown> | null;
      const entryId = entry && text(entry.entryId, 64, true);
      const name = entry && text(entry.name, 80, true);
      const rawTool = entry && typeof entry.text === "string" ? entry.text.slice(0, 65536) : undefined;
      if (!entryId || !name || rawTool === undefined || typeof entry!.isError !== "boolean") continue;
      if (name.startsWith("memory_")) continue;
      if (tools.length < MAX_TOOLS) {
        tools.push({ entryId, name, isError: entry!.isError, text: sanitizeToolEvidence(name, rawTool) });
      }
    }
    if (turns.length < MAX_TURNS) turns.push({ inputEntry, at, user, assistant, tools });
  }
  return turns;
}

export function turnText(turn: Turn) {
  return [
    turn.user,
    ...turn.assistant.map(item => item.text),
    ...turn.tools.map(item => item.text),
  ].join("\n");
}
