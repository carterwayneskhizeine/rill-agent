// Which skills there are for one location, found on the server through the location's machine (`SkillsList`'s source).
// Only on that machine, never the server's own unless it is that machine. It looks in pi's folders, in pi's order
// (project skills first), by pi's discovery. Every skill is listed, also one whose name an earlier one has: the holder
// settles a name clash after the switches (`offered.ts`). Entries are taken by name, so the same files give the same
// list.
//
// Not done as pi does: ignore files (`.gitignore` and the like) are not read, and a skill reached twice through a link
// counts twice (the holder leaves the second out as a name taken); a link to a folder holding the one it is in is not
// followed. The look tells what a watch must cover beyond the skills folders: the links' targets, and the folders (a
// `.git` created or removed moves them). Only an absence means "nothing there": any other failure fails the look. Each
// path is full, as the agent reads the file.

import { appendedPath, type Context, lastName, parentPath, pathBelow } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/server";
import { answered, entriesOf, fromRoot, present, type Where } from "./machine-paths.ts";
import type { WatchTarget } from "./project-context.ts";
import { skillFile } from "./skill-file.ts";
import type { FoundSkills, Skill, SkillSource, Skipped } from "./skills-list.ts";
import {
	directoryAllowed,
	discoveryPolicy,
	fileAllowed,
	policyPath,
	type PolicyLinks,
} from "../discovery-policy.ts";

/**
 * The skills found at a location, and what a watch must cover for them beyond its skills folders: the folders (`roots`,
 * which a `.git` created or removed changes) and the targets of the links the look followed (`linked`).
 */
export type FoundSkillsAt = FoundSkills & {
	readonly roots: readonly string[];
	readonly linked: readonly WatchTarget[];
};

/** The skills at `at`, in pi's order, and the skill files without a description (see the file's head). */
export async function foundSkills(at: Where, context: Context): Promise<FoundSkillsAt> {
	const roots = await rootsOf(at, context);
	const exclude = discoveryPolicy()?.files.exclude ?? [];
	const linked: WatchTarget[] = [];
	const walked = await Promise.all(
		roots.map(async (root) => {
			if (root.links === "refuse" && !(await directoryAllowed(at.env, root.path, context, root.links))) return [];
			const real = root.links === "refuse" ? root.path : present(await at.env.canonicalPath(root.path, context));
			return real === undefined ? [] : filesIn(at.env, root.path, real, root, true, linked, context, exclude);
		}),
	);
	let files = walked.flatMap((paths, i) =>
		paths.map((path) => ({ path, source: roots[i]!.source, links: roots[i]!.links })),
	);
	if (files.some((file) => file.links === "refuse")) {
		const allowed = await Promise.all(
			files.map((file) =>
				file.links === "refuse" ? fileAllowed(at.env, file.path, context, "refuse") : true,
			),
		);
		files = files.filter((_, i) => allowed[i]);
	}
	const texts = await Promise.all(files.map(({ path }) => at.env.readTextFile(path, context)));
	const skills: Skill[] = [];
	const skipped: Skipped[] = [];
	for (const [i, { path, source }] of files.entries()) {
		const text = present(texts[i]!);
		// Gone since the folder was listed: the next look (its watcher's report) sees it gone.
		if (text === undefined) continue;
		const { name, description, disableModelInvocation } = skillFile(text);
		if (description === undefined) {
			if (isSkillFile(path)) skipped.push({ path, source });
			continue;
		}
		skills.push({ name: name ?? folderName(path), description, path, source, disableModelInvocation });
	}
	// The walks run side by side and add links as the machine answers: by path, the same links are the same list, else
	// `coversSkills` asks for new watchers at every look.
	linked.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
	return { kind: "found", skills, skipped, roots: roots.map(({ path }) => path), linked };
}

/**
 * What to watch for the skills at `at` (`found`: the last look's there, for what it reached): every skills folder,
 * whole, missing ones too (creating one is a change); each folder's `.git` from the working folder up (one created or
 * removed moves the git root, so other folders count); and the targets of the links the look followed, which a
 * folder's watch doesn't see.
 */
export async function skillsWatchTargets(
	at: Where,
	found: FoundSkillsAt | undefined,
	context: Context,
): Promise<readonly WatchTarget[]> {
	const policy = discoveryPolicy();
	const roots = found?.roots ?? (await rootsOf(at, context)).map(({ path }) => path);
	if (policy !== undefined) {
		const excluded = { hidden: true, names: ["node_modules", ...policy.files.exclude] };
		return [...roots.map((path) => ({ path, recursive: true, exclude: excluded })), ...(found?.linked ?? [])];
	}
	const gits = await Promise.all(
		(await fromRoot(at.env, at.folder, context)).map(async (folder) => ({
			path: answered(await at.env.joinPath([folder, ".git"], context)),
		})),
	);
	return [...roots.map((path) => ({ path, recursive: true, exclude: EXCLUDED })), ...gits, ...(found?.linked ?? [])];
}

/** Whether the watchers started for `covered` cover what `found` reached: the same roots and the same links. */
export function coversSkills(covered: FoundSkillsAt | undefined, found: FoundSkillsAt): boolean {
	if (covered === undefined) return found.linked.length === 0;
	return samePaths(covered.roots, found.roots) && sameTargets(covered.linked, found.linked);
}

/** What a look never goes into, so a watch leaves it out too. */
const EXCLUDED = { hidden: true, names: ["node_modules"] };

/**
 * A skills folder: its full path, its switch, and which loose `.md` files count in it: pi's own folders count those
 * right in it (`top`), the `.agents` convention's those below its top (`below`).
 */
type Root = {
	readonly path: string;
	readonly source: SkillSource;
	readonly loose: "top" | "below" | false;
	readonly links: PolicyLinks;
};

/** The skills folders at `at`, in pi's order (see the file's head). */
async function rootsOf({ env, home, folder }: Where, context: Context): Promise<readonly Root[]> {
	const policy = discoveryPolicy();
	if (policy !== undefined) {
		const found = await Promise.all(
			policy.skills.roots.map(async (root): Promise<Root | undefined> => {
				const path = await policyPath(env, root.path, folder, context);
				if (path === undefined) return undefined;
				return {
					path,
					source: root.source,
					loose: root.loose ? "top" : false,
					links: root.links,
				};
			}),
		);
		return found.filter((root): root is Root => root !== undefined);
	}
	const join = async (parts: string[]) => answered(await env.joinPath(parts, context));
	const userAgents = await join([home, ".agents", "skills"]);
	const walked = await Promise.all(
		(await upToGitRoot(env, folder, context)).map((above) => join([above, ".agents", "skills"])),
	);
	return [
		{ path: await join([folder, ".pi", "skills"]), source: "project", loose: "top", links: "follow" },
		...walked
			.filter((path) => path !== userAgents)
			.map((path) => ({ path, source: "project", loose: "below", links: "follow" }) as const),
		{ path: await join([home, ".config", "pi", "skills"]), source: "user", loose: "top", links: "follow" },
		{ path: userAgents, source: "user", loose: "below", links: "follow" },
	];
}

/** `folder` and the folders above it, nearest first, up to the first holding a `.git` (else up to `/`). */
async function upToGitRoot(env: ExecutionEnv, folder: string, context: Context): Promise<readonly string[]> {
	const folders = (await fromRoot(env, folder, context)).toReversed();
	const git = await Promise.all(
		folders.map(async (above) => {
			const path = answered(await env.joinPath([above, ".git"], context));
			return present(await env.fileInfo(path, context)) !== undefined;
		}),
	);
	const root = git.indexOf(true);
	return root === -1 ? folders : folders.slice(0, root + 1);
}

/**
 * The skill files in `dir` of skills folder `root` (`top`: `dir` is its top; `real`: `dir`'s real path): its
 * `SKILL.md` when it has one, else those of each folder in it and its loose `.md` files that count (see the file's
 * head), in name order. Each link followed goes into `linked` (a watch target of its own); a link to a folder holding
 * `dir` is not followed (it would list itself without end), one to anywhere else is.
 */
async function filesIn(
	env: ExecutionEnv,
	dir: string,
	real: string,
	root: Root,
	top: boolean,
	linked: WatchTarget[],
	context: Context,
	exclude: readonly string[],
): Promise<readonly string[]> {
	const entries = await entriesOf(env, dir, context, exclude, root.links);
	if (entries === undefined) return [];
	const symlinkAllowed = (entry: { readonly real?: string }) =>
		root.links !== "refuse" || entry.real === undefined;
	const skill = entries.findIndex(
		(entry) => entry.name === SKILL_FILE && entry.kind === "file" && symlinkAllowed(entry),
	);
	if (skill !== -1) {
		const file = entries[skill]!;
		if (file.real !== undefined) linked.push({ path: file.real });
		return [file.path];
	}
	const loose = root.loose !== false && root.loose === (top ? "top" : "below");
	const found = await Promise.all(
		entries.map(async (entry) => {
			if (entry.name.startsWith(".") || entry.name === "node_modules" || exclude.includes(entry.name)) return [];
			if (root.links === "refuse" && entry.real !== undefined) return [];
			if (entry.kind === "directory") {
				// A name appended to a real path by its machine's rules: a path again.
				const into = entry.real ?? appendedPath(real, entry.name)!;
				if (entry.real !== undefined) {
					// A link to the folder or one above it would list itself without end.
					if (pathBelow(entry.real, real) !== undefined) return [];
					linked.push({ path: entry.real, recursive: true, exclude: EXCLUDED });
				}
				return filesIn(env, entry.path, into, root, false, linked, context, exclude);
			}
			if (!(loose && entry.kind === "file" && entry.name.endsWith(".md"))) return [];
			if (entry.real !== undefined) linked.push({ path: entry.real });
			return [entry.path];
		}),
	);
	return found.flat();
}

/** Whether two lists of paths are the same, path by path. */
function samePaths(a: readonly string[], b: readonly string[]): boolean {
	return a.length === b.length && a.every((path, i) => path === b[i]);
}

/** Whether two lists of link targets are the same, target by target. */
function sameTargets(a: readonly WatchTarget[], b: readonly WatchTarget[]): boolean {
	return (
		a.length === b.length &&
		a.every((target, i) => target.path === b[i]!.path && target.recursive === b[i]!.recursive)
	);
}

/** A folder's skill file. */
const SKILL_FILE = "SKILL.md";

/** Whether `path` is a `SKILL.md` (not a loose `.md` file). */
function isSkillFile(path: string): boolean {
	return lastName(path) === SKILL_FILE;
}

/** The name of the folder holding the file at `path`: a skill's name when its frontmatter gives none. */
function folderName(path: string): string {
	// An entry's path is full on its machine: it has a folder.
	return lastName(parentPath(path)!);
}
