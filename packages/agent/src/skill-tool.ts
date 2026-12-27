import type { AgentTool } from "@earendil-works/pi-agent-core";
import { obj, opt, str } from "@earendil-works/pi-schema";
import { listSkillResources, loadSkillBody, loadSkillResource, type DiscoveredSkill } from "./resources.ts";

const parameters = obj({
  name: str({
    minLength: 1,
    description: "Name of an available Skill from the available skills list.",
  }),
  resource: opt(str({
    minLength: 1,
    description: "Optional relative path of a bundled text file inside the Skill's directory, such as references/format.md.",
  })),
});

export function createSkillTool(options: { skills: readonly DiscoveredSkill[]; preloaded?: string }): AgentTool<typeof parameters> {
  const skills = new Map(options.skills.map(skill => [skill.name, skill]));
  const loaded = new Set(options.preloaded ? [options.preloaded] : []);
  return {
    name: "skill",
    label: "Skill",
    description: "Load the instructions of an available Skill, or read one bundled text file from a loaded Skill by relative path. Call without resource to load the Skill body. Use this only when the task matches the Skill description, and load a Skill once per turn, even if it was used in an earlier turn.",
    parameters,
    // Strict sampling would require null for an omitted optional resource.
    constrainedSampling: false as const,
    async execute(_id, { name, resource }, signal) {
      signal?.throwIfAborted();
      const skill = skills.get(name);
      if (!skill) {
        throw new Error(`Skill "${name}" is not available. Use an exact name from the available skills list.`);
      }
      if (resource !== undefined) {
        if (!loaded.has(name)) {
          throw new Error(`Load Skill "${name}" once before reading its bundled files.`);
        }
        const text = await loadSkillResource(skill, resource, signal);
        return {
          content: [{ type: "text", text: `Skill resource: ${skill.name}/${resource}\n\n${text}` }],
          details: { skill: skill.name, source: skill.source, resource },
        };
      }
      const body = loadSkillBody(skill);
      const resourcesList = listSkillResources(skill);
      const lines: string[] = [];
      const alreadyLoaded = loaded.has(name);
      if (alreadyLoaded) {
        const notice = options.preloaded === name
          ? `Skill "${name}" is selected for this turn; its instructions are already in the system prompt. Do not load it again.`
          : `Skill "${name}" was already loaded in this turn.`;
        lines.push(notice);
      } else {
        loaded.add(name);
        lines.push(`Skill: ${skill.name}`, `Source: ${skill.source}`, "", body);
      }
      if (resourcesList.length) {
        lines.push("", "Bundled resources (read only the files you need with the skill tool's resource field):");
        for (const item of resourcesList) lines.push(`- ${item}`);
      } else if (!alreadyLoaded) {
        lines.push("", "Bundled resources: none.");
      }
      return {
        content: [{ type: "text", text: lines.join("\n") }],
        details: { skill: skill.name, source: skill.source },
      };
    },
  };
}
