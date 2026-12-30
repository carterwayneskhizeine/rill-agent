import { buildTurnSystemPrompt } from "../src/system-prompt.ts";
import assert from "node:assert/strict";
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import type { FileHandle } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test, type TestContext } from "node:test";
import { openWorkspace } from "../../tools/src/workspace.ts";
import {
  PROJECT_INSTRUCTIONS_MAX_BYTES, SKILL_MAX_COUNT, SKILL_MAX_BYTES,
  buildSkillMetadata, listSkillResources, loadSkillBody, loadSkillResource, loadTurnResources,
  resourceSummary, skillToolDetail, verifySkill,
} from "../src/resources.ts";
import { createSkillTool } from "../src/skill-tool.ts";

interface SkillSpec {
  name?: string;
  description?: string;
  body?: string;
  frontmatter?: string;
  extra?: string;
  files?: Record<string, string | Buffer>;
}

function addSkill(dir: string, spec: SkillSpec) {
  mkdirSync(dir, { recursive: true });
  const frontmatter = spec.frontmatter ?? [
    `name: ${JSON.stringify(spec.name)}`,
    `description: ${JSON.stringify(spec.description ?? `Use ${spec.name}.`)}`,
    ...(spec.extra ? [spec.extra] : []),
  ].join("\n");
  writeFileSync(join(dir, "SKILL.md"), `---\n${frontmatter}\n---\n\n${spec.body ?? ""}\n`);
  for (const [relative, content] of Object.entries(spec.files ?? {})) {
    const file = join(dir, relative);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, content);
  }
}

function toolText(result: { content: readonly { type: string; text?: string }[] }) {
  return result.content.flatMap(part => part.type === "text" ? [part.text ?? ""] : []).join("");
}

async function tempTree(t: TestContext): Promise<{ base: string; home: string; workspace: string; root: FileHandle }> {
  const base = mkdtempSync(join(tmpdir(), "rill-resources-"));
  const home = join(base, "home");
  const workspace = join(base, "work");
  mkdirSync(home);
  mkdirSync(workspace);
  const root = await openWorkspace(workspace);
  t.after(async () => {
    await root.close();
    rmSync(base, { recursive: true, force: true });
  });
  return { base, home, workspace, root };
}

test("project instructions require trust, reload edits, prefer AGENTS.md and enforce bounds", async t => {
  const { home, workspace, root } = await tempTree(t);
  const load = (trustProject: boolean) => loadTurnResources({
    workspace: { root, path: workspace }, trustProject, home, extraDirs: [],
  });
  const agents = join(workspace, "AGENTS.md");
  const claude = join(workspace, "CLAUDE.md");

  assert.equal(load(true).instructions.state, "none");
  assert.doesNotMatch(buildTurnSystemPrompt("test/model", load(true)), /<project_instructions>/);

  writeFileSync(agents, "RULE_ONE\n");
  const untrusted = load(false);
  assert.equal(untrusted.instructions.state, "untrusted");
  assert.equal(untrusted.instructions.file, "AGENTS.md");
  assert.equal(untrusted.instructions.path, agents);
  assert.equal(untrusted.instructions.content, undefined);
  assert.doesNotMatch(buildTurnSystemPrompt("test/model", untrusted), /<project_instructions>/);

  const loaded = load(true);
  assert.equal(loaded.instructions.state, "loaded");
  assert.equal(loaded.instructions.file, "AGENTS.md");
  assert.equal(loaded.instructions.bytes, "RULE_ONE\n".length);
  assert.equal(loaded.instructions.truncated, undefined);
  const prompt = buildTurnSystemPrompt("test/model", loaded);
  assert.match(prompt, /^You are Rill.*\n[\s\S]*Project instructions from AGENTS\.md/);
  assert.match(prompt, /<project_instructions source="AGENTS\.md">\nRULE_ONE/);
  assert.match(prompt, /cannot grant tool access or change Rill's permissions/);
  assert.equal(prompt.split("RULE_ONE").length - 1, 1);

  writeFileSync(claude, "CLAUDE_RULE\n");
  const preferred = load(true);
  assert.equal(preferred.instructions.file, "AGENTS.md");
  assert.doesNotMatch(buildTurnSystemPrompt("test/model", preferred), /CLAUDE_RULE/);

  writeFileSync(agents, "RULE_TWO\n");
  const edited = load(true);
  assert.match(edited.instructions.content ?? "", /RULE_TWO/);
  assert.doesNotMatch(buildTurnSystemPrompt("test/model", edited), /RULE_ONE/);

  rmSync(agents);
  const fallback = load(true);
  assert.equal(fallback.instructions.state, "loaded");
  assert.equal(fallback.instructions.file, "CLAUDE.md");
  assert.match(fallback.instructions.content ?? "", /CLAUDE_RULE/);

  writeFileSync(agents, "a".repeat(PROJECT_INSTRUCTIONS_MAX_BYTES + 100));
  const truncated = load(true);
  assert.equal(truncated.instructions.state, "loaded");
  assert.equal(truncated.instructions.truncated, true);
  assert.equal(truncated.instructions.bytes, PROJECT_INSTRUCTIONS_MAX_BYTES + 100);
  assert.match(truncated.instructions.content ?? "", /Project instructions truncated at 32 KiB\./);

  writeFileSync(agents, Buffer.from([0, 1, 2, 3]));
  const binary = load(true);
  assert.equal(binary.instructions.state, "rejected");
  assert.match(binary.instructions.reason ?? "", /UTF-8/);
  assert.equal(binary.instructions.content, undefined);
  assert.doesNotMatch(buildTurnSystemPrompt("test/model", binary), /<project_instructions>/);

  const outside = join(home, "outside.md");
  writeFileSync(outside, "OUTSIDE_RULE\n");
  rmSync(agents);
  symlinkSync(outside, agents);
  const linked = load(true);
  assert.equal(linked.instructions.state, "rejected");
  assert.match(linked.instructions.reason ?? "", /link/i);
  assert.equal(linked.instructions.content, undefined);
  assert.doesNotMatch(buildTurnSystemPrompt("test/model", linked), /OUTSIDE_RULE/);

  rmSync(agents);
  linkSync(outside, agents);
  const hardLinked = load(true);
  assert.equal(hardLinked.instructions.state, "rejected");
  assert.match(hardLinked.instructions.reason ?? "", /regular file|link/i);
  assert.equal(hardLinked.instructions.content, undefined);
});

test("skill discovery honors scope order, trust, collisions, extra directories and damaged entries", async t => {
  const { base, home, workspace, root } = await tempTree(t);
  const projectSkills = join(workspace, ".agents", "skills");
  const userSkills = join(home, ".agents", "skills");
  const extra = join(base, "extra-skills");
  const direct = join(base, "direct-skill");
  const missing = join(base, "missing-skills");
  const linkedScope = join(base, "linked-skills");
  symlinkSync(extra, linkedScope);

  addSkill(join(projectSkills, "project-skill"), { name: "project-skill", description: "Project procedure", body: "BODY_PROJECT" });
  addSkill(join(projectSkills, "group", "inner"), { name: "nested-skill", description: "Nested procedure" });
  addSkill(join(projectSkills, "shared"), { name: "shared", description: "Project winner" });
  addSkill(join(userSkills, "user-skill"), { name: "user-skill", description: "User procedure" });
  addSkill(join(userSkills, "shared"), { name: "shared", description: "User loser" });
  addSkill(join(extra, "extra-only"), { name: "extra-only", description: "Extra procedure" });
  addSkill(join(extra, "shared"), { name: "shared", description: "Extra loser" });
  addSkill(direct, { name: "direct-one", description: "Direct procedure" });

  addSkill(join(projectSkills, "bad-yaml"), { frontmatter: "name: [broken" });
  addSkill(join(projectSkills, "missing-description"), { frontmatter: "name: missing-description" });
  addSkill(join(projectSkills, "bad-name"), { frontmatter: "name: Bad_Name\ndescription: Bad name" });
  addSkill(join(projectSkills, "long-description"), { name: "long-description", description: "d".repeat(1025) });
  addSkill(join(projectSkills, "binary"), { frontmatter: "name: binary\ndescription: Binary", body: "x" });
  writeFileSync(join(projectSkills, "binary", "SKILL.md"), Buffer.from([0xff, 0xfe, 0xfd]));
  const outsideFile = join(base, "outside.md");
  writeFileSync(outsideFile, `---\nname: linked-file\ndescription: Linked file\n---\n`);
  mkdirSync(join(projectSkills, "symlink-file"));
  symlinkSync(outsideFile, join(projectSkills, "symlink-file", "SKILL.md"));
  addSkill(join(base, "outside-dir"), { name: "linked-dir" });
  symlinkSync(join(base, "outside-dir"), join(projectSkills, "symlink-dir"));
  mkdirSync(join(projectSkills, "hard-linked"));
  linkSync(outsideFile, join(projectSkills, "hard-linked", "SKILL.md"));
  addSkill(join(projectSkills, ".hidden"), { name: "hidden-skill" });
  addSkill(join(projectSkills, "node_modules"), { name: "node-skill" });
  addSkill(join(home, ".pi", "agent", "skills", "decoy"), { name: "decoy", description: "Pi default skill" });

  const load = (trustProject: boolean) => loadTurnResources({
    workspace: { root, path: workspace }, trustProject, home,
    extraDirs: [extra, direct, extra, "relative/skills", missing, linkedScope],
  });

  const untrusted = load(false);
  assert.equal(untrusted.skills.projectSkipped, true);
  const untrustedNames = untrusted.skills.skills.map(skill => `${skill.name}:${skill.source}`);
  assert.deepEqual(untrustedNames.sort(), [
    "direct-one:extra", "extra-only:extra", "shared:extra", "user-skill:user",
  ]);
  assert.equal(untrusted.skills.skills.find(skill => skill.name === "shared")?.description, "Extra loser");
  assert.ok(!untrusted.skills.skills.some(skill => skill.name === "project-skill"));

  const trusted = load(true);
  assert.equal(trusted.skills.projectSkipped, false);
  const names = trusted.skills.skills.map(skill => `${skill.name}:${skill.source}`).sort();
  assert.deepEqual(names, [
    "direct-one:extra", "extra-only:extra", "nested-skill:project",
    "project-skill:project", "shared:project", "user-skill:user",
  ]);
  assert.equal(trusted.skills.skills.find(skill => skill.name === "shared")?.description, "Project winner");
  for (const rejected of ["bad-yaml", "missing-description", "bad-name", "long-description", "binary",
    "linked-file", "linked-dir", "hard-linked", "hidden-skill", "node-skill", "decoy"]) {
    assert.ok(!trusted.skills.skills.some(skill => skill.name === rejected), rejected);
  }
  assert.ok(trusted.skills.diagnostics.some(item => item.kind === "collision" && item.message.includes("shared")));
  assert.ok(trusted.skills.diagnostics.filter(item => item.kind === "collision" && item.message.includes("shared")).length >= 2);
  assert.ok(trusted.skills.diagnostics.some(item => item.kind === "invalid" && /Invalid YAML/.test(item.message)));
  assert.ok(trusted.skills.diagnostics.some(item => item.kind === "invalid" && /description is required/.test(item.message)));
  assert.ok(trusted.skills.diagnostics.some(item => item.kind === "invalid" && /lowercase letters/.test(item.message)));
  assert.ok(trusted.skills.diagnostics.some(item => item.kind === "invalid" && /description exceeds/.test(item.message)));
  assert.ok(trusted.skills.diagnostics.some(item => item.kind === "invalid" && /UTF-8/.test(item.message)));
  assert.ok(trusted.skills.diagnostics.some(item => item.kind === "symlink"));
  assert.ok(trusted.skills.diagnostics.some(item => item.message.includes("must be an absolute path")));
  assert.ok(trusted.skills.diagnostics.some(item => item.kind === "skipped" && item.message.includes("does not exist")));
  assert.ok(existsSync(join(home, ".pi", "agent", "skills", "decoy", "SKILL.md")));
  assert.deepEqual(resourceSummary(trusted).skills.map(skill => skill.name).sort(), names.map(entry => entry.split(":")[0]).sort());
  assert.equal(resourceSummary(trusted).projectSkillsSkipped, false);
  assert.equal(resourceSummary(untrusted).projectSkillsSkipped, true);
});

test("skill discovery includes ~/.rill/skills after extra directories and before ~/.agents/skills", async t => {
  const { base, home, workspace, root } = await tempTree(t);
  const extra = join(base, "extra-skills");
  addSkill(join(home, ".rill", "skills", "shared"), { name: "shared", description: "Rill user winner" });
  addSkill(join(home, ".rill", "skills", "rill-only"), { name: "rill-only", description: "Rill only" });
  addSkill(join(home, ".agents", "skills", "shared"), { name: "shared", description: "Agents user loser" });
  addSkill(join(home, ".agents", "skills", "agents-only"), { name: "agents-only", description: "Agents only" });
  addSkill(join(extra, "shared"), { name: "shared", description: "Extra winner" });
  const outside = join(base, "outside.md");
  writeFileSync(outside, "---\nname: linked\ndescription: Linked\n---\n");
  mkdirSync(join(home, ".rill", "skills", "linked"), { recursive: true });
  symlinkSync(outside, join(home, ".rill", "skills", "linked", "SKILL.md"));

  const withExtra = loadTurnResources({
    workspace: { root, path: workspace }, trustProject: false, home, extraDirs: [extra],
  });
  assert.deepEqual(withExtra.skills.skills.map(skill => `${skill.name}:${skill.source}`).sort(), [
    "agents-only:user", "rill-only:user", "shared:extra",
  ]);
  assert.equal(withExtra.skills.skills.find(skill => skill.name === "shared")?.description, "Extra winner");
  assert.ok(withExtra.skills.diagnostics.some(item => item.kind === "symlink" && item.path.includes(".rill/skills/linked")));

  const withoutExtra = loadTurnResources({
    workspace: { root, path: workspace }, trustProject: false, home, extraDirs: [],
  });
  assert.equal(withoutExtra.skills.skills.find(skill => skill.name === "shared")?.description, "Rill user winner");
  const noProject = loadTurnResources({ trustProject: false, home, extraDirs: [] });
  assert.deepEqual(noProject.skills.skills.map(skill => `${skill.name}:${skill.source}`).sort(), [
    "agents-only:user", "rill-only:user", "shared:user",
  ]);
});

test("skill bodies, resources, metadata, tool execution and stale files stay bounded and safe", async t => {
  const { base, home, workspace, root } = await tempTree(t);
  const skillDir = join(workspace, ".agents", "skills", "alpha");
  const secret = join(base, "secret.txt");
  writeFileSync(secret, "TOP_SECRET\n");
  addSkill(skillDir, {
    name: "alpha", description: `Use <alpha> & "friends"`, body: "BODY_ALPHA\nSecond line",
    files: {
      "references/note.md": "NOTE_ALPHA\n",
      "scripts/run.sh": "echo script\n",
      ".hidden": "hidden\n",
      "references/big.txt": "b".repeat(32 * 1024 + 1),
      "references/binary.txt": Buffer.from([0, 1, 2]),
      "references/invalid.txt": Buffer.from([0xff, 0xfe]),
    },
  });
  writeFileSync(join(skillDir, "references", "link.md"), "placeholder");
  rmSync(join(skillDir, "references", "link.md"));
  symlinkSync(secret, join(skillDir, "references", "link.md"));
  linkSync(secret, join(skillDir, "references", "hard.md"));

  const resources = loadTurnResources({ workspace: { root, path: workspace }, trustProject: true, home, extraDirs: [] });
  const skill = resources.skills.skills.find(item => item.name === "alpha");
  assert.ok(skill);
  assert.equal(skill.source, "project");
  assert.equal(skill.displayPath, join(workspace, ".agents", "skills", "alpha", "SKILL.md"));

  const metadata = buildSkillMetadata(resources.skills.skills);
  assert.match(metadata, /<name>alpha<\/name>/);
  assert.match(metadata, /&lt;alpha&gt; &amp; &quot;friends&quot;/);
  assert.match(metadata, /<source>project<\/source>/);
  assert.doesNotMatch(metadata, /BODY_ALPHA|NOTE_ALPHA/);
  const basePrompt = buildTurnSystemPrompt("test/model", resources);
  assert.doesNotMatch(basePrompt, /BODY_ALPHA/);
  const body = loadSkillBody(skill);
  assert.match(body, /BODY_ALPHA\nSecond line/);
  const selectedPrompt = buildTurnSystemPrompt("test/model", resources, { skill, body });
  assert.match(selectedPrompt, /<selected_skill name="alpha" source="project">\nBODY_ALPHA\nSecond line\n<\/selected_skill>/);
  assert.equal(selectedPrompt.split("BODY_ALPHA").length - 1, 1);

  assert.equal(await loadSkillResource(skill, "references/note.md"), "NOTE_ALPHA\n");
  assert.equal(await loadSkillResource(skill, "scripts/run.sh"), "echo script\n");
  const listed = listSkillResources(skill);
  assert.ok(listed.includes("references/note.md"));
  assert.ok(listed.includes("scripts/run.sh"));
  assert.ok(!listed.includes("SKILL.md"));
  assert.ok(!listed.includes("references/link.md"));
  assert.ok(!listed.includes(".hidden"));

  for (const path of ["../secret.txt", "/etc/passwd", "file:///etc/passwd", "~/secret.txt", "references/../../secret.txt", ""]) {
    await assert.rejects(loadSkillResource(skill, path), /Denied/, path);
  }
  await assert.rejects(loadSkillResource(skill, "references/link.md"), /Denied|not exist/, "symlink resource");
  await assert.rejects(loadSkillResource(skill, "references/hard.md"), /Denied/, "hard-linked resource");
  await assert.rejects(loadSkillResource(skill, "references/big.txt"), /32 KiB/, "oversized resource");
  await assert.rejects(loadSkillResource(skill, "references/binary.txt"), /UTF-8/, "binary resource");
  await assert.rejects(loadSkillResource(skill, "references/invalid.txt"), /UTF-8/, "invalid UTF-8 resource");

  const tool = createSkillTool({ skills: resources.skills.skills });
  assert.equal(tool.name, "skill");
  assert.equal(tool.constrainedSampling, false);
  const parameters = tool.parameters as { required?: string[]; properties?: Record<string, unknown> };
  assert.deepEqual(parameters.required, ["name"]);
  assert.ok(parameters.properties?.resource);
  await assert.rejects(tool.execute("id", { name: "unknown" }, new AbortController().signal), /not available/);
  await assert.rejects(tool.execute("id", { name: "alpha", resource: "references/note.md" }, new AbortController().signal),
    /Load Skill "alpha" once/);
  const loaded = await tool.execute("id", { name: "alpha" }, new AbortController().signal);
  const loadedText = toolText(loaded);
  assert.match(loadedText, /BODY_ALPHA/);
  assert.match(loadedText, /references\/note\.md/);
  assert.deepEqual(loaded.details, { skill: "alpha", source: "project" });
  assert.equal(skillToolDetail(loaded.details), "alpha (project)");
  const resourceResult = await tool.execute("id2", { name: "alpha", resource: "references/note.md" }, new AbortController().signal);
  assert.match(toolText(resourceResult), /NOTE_ALPHA/);
  assert.deepEqual(resourceResult.details, { skill: "alpha", source: "project", resource: "references/note.md" });
  assert.equal(skillToolDetail(resourceResult.details), "alpha/references/note.md");
  assert.equal(skillToolDetail({}), undefined);
  const repeated = await tool.execute("id3", { name: "alpha" }, new AbortController().signal);
  assert.doesNotMatch(toolText(repeated), /BODY_ALPHA/);
  await assert.rejects(tool.execute("id4", { name: "alpha", resource: "../secret.txt" }, new AbortController().signal), /Denied/);

  const preloaded = createSkillTool({ skills: resources.skills.skills, preloaded: "alpha" });
  const preloadedBody = await preloaded.execute("id5", { name: "alpha" }, new AbortController().signal);
  const preloadedText = toolText(preloadedBody);
  assert.match(preloadedText, /already in the system prompt/);
  assert.doesNotMatch(preloadedText, /BODY_ALPHA/);
  assert.match(toolText(await preloaded.execute("id6", { name: "alpha", resource: "references/note.md" }, new AbortController().signal)),
    /NOTE_ALPHA/);

  const aborted = new AbortController();
  aborted.abort();
  await assert.rejects(tool.execute("id7", { name: "alpha" }, aborted.signal));

  writeFileSync(join(skillDir, "SKILL.md"), `---\nname: alpha\ndescription: Use alpha\n---\n\nBODY_NEW\n`);
  assert.match(loadSkillBody(skill), /BODY_NEW/);
  writeFileSync(join(skillDir, "SKILL.md"), `---\nname: renamed\ndescription: Use alpha\n---\n\nBODY_NEW\n`);
  assert.throws(() => loadSkillBody(skill), /changed/);
  assert.throws(() => verifySkill(skill), /changed/);
  await assert.rejects(tool.execute("renamed", { name: "alpha", resource: "references/note.md" }), /changed/);
  await assert.rejects(preloaded.execute("renamed", { name: "alpha" }), /changed/);
  rmSync(skillDir, { recursive: true, force: true });
  assert.throws(() => loadSkillBody(skill), /does not exist/);
  await assert.rejects(tool.execute("id8", { name: "alpha" }, new AbortController().signal), /does not exist/);
  await assert.rejects(loadSkillResource(skill, "references/note.md"), /does not exist/);
});

test("skill discovery enforces body size, catalog count and resource listing limits", async t => {
  const { base, home } = await tempTree(t);
  const extra = join(base, "limits");
  addSkill(join(extra, "huge"), {
    name: "huge", description: "Huge body", body: "x".repeat(SKILL_MAX_BYTES + 1),
  });
  const many = join(base, "many");
  for (let index = 0; index < SKILL_MAX_COUNT + 1; index++) {
    const name = `limit-${String(index).padStart(3, "0")}`;
    addSkill(join(many, name), { name, description: "Short." });
  }
  const files: Record<string, string> = {};
  for (let index = 0; index < 55; index++) files[`notes/${String(index).padStart(2, "0")}.md`] = `${index}\n`;
  addSkill(join(base, "listing"), { name: "listing", description: "Many files", files });
  const resources = loadTurnResources({ home, extraDirs: [extra, many] });
  assert.equal(resources.skills.skills.length, SKILL_MAX_COUNT);
  assert.ok(!resources.skills.skills.some(skill => skill.name === "huge"));
  assert.ok(resources.skills.diagnostics.some(item => item.kind === "invalid" && /32 KiB/.test(item.message)));
  assert.ok(resources.skills.diagnostics.some(item => item.kind === "limit" && /catalog limit/.test(item.message)));
  const listResources = loadTurnResources({ home, extraDirs: [join(base, "listing")] });
  const listing = listResources.skills.skills.find(skill => skill.name === "listing");
  assert.ok(listing);
  assert.equal(listSkillResources(listing).length, 50);
});

test("a discovered Skill cannot follow a replaced ancestor outside its allowed directory", async t => {
  const { base, home, workspace, root } = await tempTree(t);
  const scope = join(workspace, ".agents", "skills");
  addSkill(join(scope, "group", "alpha"), {
    name: "alpha", body: "ORIGINAL", files: { "references/note.md": "original" },
  });
  const options = { workspace: { root, path: workspace }, trustProject: true, home, extraDirs: [] };
  const skill = loadTurnResources(options).skills.skills[0];
  assert.equal(loadSkillBody(skill).trim(), "ORIGINAL");
  const other = join(base, "outside");
  addSkill(join(other, "alpha"), {
    name: "alpha", body: "OUTSIDE_SECRET", files: { "references/note.md": "outside-secret" },
  });
  renameSync(join(scope, "group"), join(scope, "old"));
  symlinkSync(other, join(scope, "group"));
  assert.throws(() => loadSkillBody(skill), /Denied/);
  await assert.rejects(loadSkillResource(skill, "references/note.md"), /Denied/);
  assert.deepEqual(listSkillResources(skill), []);
  const linkedExtra = join(scope, "group", "alpha");
  assert.equal(loadTurnResources({ home, extraDirs: [linkedExtra] }).skills.skills.length, 0);
});

test("Pi frontmatter parsing still requires explicit string fields for Rill Skills", async t => {
  const { home } = await tempTree(t);
  const dir = join(home, ".agents", "skills");
  addSkill(join(dir, "missing"), { frontmatter: "description: No name" });
  addSkill(join(dir, "numeric"), { frontmatter: "name: 123\ndescription: Numeric name" });
  addSkill(join(dir, "list"), { frontmatter: "name: list\ndescription: [invalid]" });
  addSkill(join(dir, "valid"), { frontmatter: "name: valid\ndescription: >-\n  Two\n  lines" });
  const { skills, diagnostics } = loadTurnResources({ home, extraDirs: [] }).skills;
  assert.deepEqual(skills.map(skill => skill.description), ["Two lines"]);
  assert.deepEqual(diagnostics.map(item => item.message),
    ["description is required.", "name is required.", "name is required."]);
});
