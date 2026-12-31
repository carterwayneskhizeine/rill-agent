// The discovery policy read from `PI_ROAM_DISCOVERY`: the roots and names the prompt, MCP and file plugins may touch.
// When the variable is absent every plugin keeps upstream behavior. When it is present it is validated once per call:
// malformed policy fails closed before a path, watch or read is built.

/** The environment variable that carries the JSON policy. */
export const DISCOVERY_ENV = "PI_ROAM_DISCOVERY";

/** Which switch an AGENTS.md candidate folder belongs to. */
export type AgentsRootSource = "serverGlobal" | "machineGlobal" | "workingFolder";

/** The two switches a skill or template root belongs to. */
export type PromptRootSource = "user" | "project";

/** How a policy root treats symbolic links. */
export type PolicyLinks = "follow" | "refuse";

export type AgentsRoot = { readonly path: string; readonly source: AgentsRootSource };

export type SkillRoot = {
	readonly path: string;
	readonly source: PromptRootSource;
	readonly loose: boolean;
	readonly links: PolicyLinks;
};

export type TemplateRoot = { readonly path: string; readonly source: PromptRootSource };

export type DiscoveryPolicy = {
	readonly agentsFiles: {
		readonly roots: readonly AgentsRoot[];
		readonly names: readonly string[];
		readonly links: PolicyLinks;
	};
	readonly skills: { readonly roots: readonly SkillRoot[] };
	readonly templates: { readonly roots: readonly TemplateRoot[] };
	readonly mcpFiles: { readonly machine: boolean; readonly project: boolean };
	readonly files: { readonly exclude: readonly string[] };
};

/** A policy path environment: the methods every plugin's ExecutionEnv already has. */
export type PolicyEnv = {
	absolutePath(
		path: string,
		context: PolicyContext,
	): Promise<{ ok: true; value: string } | { ok: false; error: unknown }>;
	joinPath(
		parts: readonly string[],
		context: PolicyContext,
	): Promise<{ ok: true; value: string } | { ok: false; error: unknown }>;
	fileInfo(
		path: string,
		context: PolicyContext,
	): Promise<
		| { ok: true; value: { readonly kind: string; readonly nlink?: number } }
		| { ok: false; error: unknown }
	>;
};

/** Anything carrying the cancellation signal Context has. */
export type PolicyContext = { readonly abortSignal?: unknown };

function fail(where: string, what: string): never {
	throw new Error(`${DISCOVERY_ENV}: ${where} ${what}`);
}

function object(value: unknown, where: string, keys: readonly string[]): Record<string, unknown> {
	if (typeof value !== "object" || value === null || Array.isArray(value)) fail(where, "must be an object");
	const found = value as Record<string, unknown>;
	for (const key of Object.keys(found)) {
		if (!keys.includes(key)) fail(`${where}.${key}`, "is not a policy field");
	}
	for (const key of keys) {
		if (!Object.hasOwn(found, key)) fail(`${where}.${key}`, "is required");
	}
	return found;
}

function array(value: unknown, where: string): readonly unknown[] {
	if (!Array.isArray(value)) fail(where, "must be an array");
	return value;
}

function bool(value: unknown, where: string): boolean {
	if (typeof value !== "boolean") fail(where, "must be a boolean");
	return value;
}

function oneOf<T extends string>(value: unknown, where: string, choices: readonly T[]): T {
	if (typeof value !== "string" || !choices.includes(value as T)) {
		fail(where, `must be one of ${choices.join(", ")}`);
	}
	return value as T;
}

function name(value: unknown, where: string): string {
	if (typeof value !== "string" || value === "" || value === "." || value === ".." || value.includes("/") ||
		value.includes("\\") || value.includes("\0")) {
		fail(where, "must be one plain file name");
	}
	return value;
}

function rootPath(value: unknown, where: string, source: string, folderSource: string): string {
	if (typeof value !== "string" || value === "" || value.includes("\0") || value.includes("\\")) {
		fail(where, "must be a path");
	}
	const parts = value.split("/");
	if (parts.some((part) => part === ".." || part === ".")) fail(where, "must not contain . or .. segments");
	const hasFolder = value === "<folder>" || value.startsWith("<folder>/");
	if (value.includes("<folder>") && !hasFolder) fail(where, "has a misplaced <folder> placeholder");
	if (hasFolder && source !== folderSource) fail(where, `<folder> is only for a ${folderSource} root`);
	if (!hasFolder && !value.startsWith("/") && value !== "~" && !value.startsWith("~/")) {
		fail(where, "must be absolute, ~-relative or begin with <folder>");
	}
	return value;
}

/** The policy from `PI_ROAM_DISCOVERY`, or `undefined` when the variable is unset. Invalid values throw. */
export function discoveryPolicy(): DiscoveryPolicy | undefined {
	const raw = process.env[DISCOVERY_ENV];
	if (raw === undefined) return undefined;
	let parsed: unknown;
	try {
		parsed = JSON.parse(raw);
	} catch {
		fail("policy", "is not valid JSON");
	}
	const top = object(parsed, "policy", ["agentsFiles", "skills", "templates", "mcpFiles", "files"]);
	const agents = object(top.agentsFiles, "agentsFiles", ["roots", "names", "links"]);
	const agentRoots = array(agents.roots, "agentsFiles.roots").map((value, index): AgentsRoot => {
		const where = `agentsFiles.roots[${index}]`;
		const root = object(value, where, ["path", "source"]);
		const source = oneOf(root.source, `${where}.source`, ["serverGlobal", "machineGlobal", "workingFolder"]);
		return {
			path: rootPath(root.path, `${where}.path`, source, "workingFolder"),
			source,
		};
	});
	const names = array(agents.names, "agentsFiles.names").map((value, index) =>
		name(value, `agentsFiles.names[${index}]`),
	);
	if (names.length === 0) fail("agentsFiles.names", "must not be empty");
	if (new Set(names).size !== names.length) fail("agentsFiles.names", "must not repeat a name");
	const skills = object(top.skills, "skills", ["roots"]);
	const skillRoots = array(skills.roots, "skills.roots").map((value, index): SkillRoot => {
		const where = `skills.roots[${index}]`;
		const root = object(value, where, ["path", "source", "loose", "links"]);
		const source = oneOf(root.source, `${where}.source`, ["user", "project"]);
		return {
			path: rootPath(root.path, `${where}.path`, source, "project"),
			source,
			loose: bool(root.loose, `${where}.loose`),
			links: oneOf(root.links, `${where}.links`, ["follow", "refuse"]),
		};
	});
	const templates = object(top.templates, "templates", ["roots"]);
	const templateRoots = array(templates.roots, "templates.roots").map((value, index): TemplateRoot => {
		const where = `templates.roots[${index}]`;
		const root = object(value, where, ["path", "source"]);
		const source = oneOf(root.source, `${where}.source`, ["user", "project"]);
		return { path: rootPath(root.path, `${where}.path`, source, "project"), source };
	});
	const mcp = object(top.mcpFiles, "mcpFiles", ["machine", "project"]);
	const files = object(top.files, "files", ["exclude"]);
	const exclude = array(files.exclude, "files.exclude").map((value, index) =>
		name(value, `files.exclude[${index}]`),
	);
	if (new Set(exclude).size !== exclude.length) fail("files.exclude", "must not repeat a name");
	return {
		agentsFiles: {
			roots: agentRoots,
			names,
			links: oneOf(agents.links, "agentsFiles.links", ["follow", "refuse"]),
		},
		skills: { roots: skillRoots },
		templates: { roots: templateRoots },
		mcpFiles: {
			machine: bool(mcp.machine, "mcpFiles.machine"),
			project: bool(mcp.project, "mcpFiles.project"),
		},
		files: { exclude },
	};
}

/** The file names listings leave out entirely (before metadata is read). */
export function excludedNames(): readonly string[] {
	return discoveryPolicy()?.files.exclude ?? [];
}

/** A policy path resolved on `env`; `<folder>` is `folder` (required when the path uses it). */
export async function policyPath(
	env: PolicyEnv,
	raw: string,
	folder: string | undefined,
	context: PolicyContext,
): Promise<string | undefined> {
	if (raw === "<folder>" || raw.startsWith("<folder>/")) {
		if (folder === undefined) return undefined;
		const suffix = raw === "<folder>" ? "" : raw.slice("<folder>/".length);
		if (suffix === "") return folder;
		const joined = await env.joinPath([folder, ...suffix.split("/")], context);
		return joined.ok ? joined.value : undefined;
	}
	const absolute = await env.absolutePath(raw, context);
	return absolute.ok ? absolute.value : undefined;
}

/** Whether `path` may be used as a file under `links`: refusing links needs a regular file with one link. */
export async function fileAllowed(
	env: PolicyEnv,
	path: string,
	context: PolicyContext,
	links: PolicyLinks,
): Promise<boolean> {
	if (links !== "refuse") return true;
	const info = await env.fileInfo(path, context);
	if (!info.ok || info.value.kind !== "file") return false;
	return info.value.nlink === undefined || info.value.nlink === 1;
}

/** Whether `path` may be used as a folder under `links`: refusing links rejects a symbolic link folder. */
export async function directoryAllowed(
	env: PolicyEnv,
	path: string,
	context: PolicyContext,
	links: PolicyLinks,
): Promise<boolean> {
	if (links !== "refuse") return true;
	const info = await env.fileInfo(path, context);
	return info.ok && info.value.kind === "directory";
}
