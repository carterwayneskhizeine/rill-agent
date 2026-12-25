import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const questions = [
  "你有什么记忆？", "我的 MBTI 是什么？", "我以前在上海做什么工作？", "我有哪些个人项目？",
  "我的职业经历是什么？", "我的第一辆自行车是什么颜色？", "我的 MBTI 是什么？",
  "今天一起编故事，主角代号 K82。只回复收到。", "故事主角的代号是什么？",
];

export function sample(root: string) {
  const dir = join(root, "library");
  mkdirSync(join(dir, "topics"), { recursive: true });
  const files = {
    "README.md": "# 目录\n林雾 MBTI 上海 工作 个人项目 [简介](topics/bio.md)",
    "sources.md": "# 来源索引\n林雾 MBTI 上海 工作 个人项目 来源列表",
    "topics/bio.md": "# 简介\n林雾（别名 Mistfox）的 MBTI 是 INFP。",
    "topics/jobs.md": "# 任职记录\n曾在上海担任展览设计师，负责布展。",
    "topics/build.md": "# 个人项目\n纸月 PaperMoon 是读书工具。\n\n云帆 SkySail 是天气应用。",
    "topics/taste.md": "# 偏好\n喜欢乌龙茶。",
    "topics/money.md": "# 财务\n账户代号 PRIVATE723。",
    "topics/other.md": "# 其他人物\n上海路的展览参观者 OTHER937。",
  };
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
  return dir;
}
