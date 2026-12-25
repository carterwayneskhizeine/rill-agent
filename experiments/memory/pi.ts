import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { once } from "node:events";
import { writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { skill } from "./integration/sample.ts";

export type Call = { name: string; args: object };
type Payload = {
  messages: { role: string; content: string | { text: string }[]; tool_call_id?: string }[];
  tools?: { function: { name: string } }[];
};

// The loopback model follows a fixed script. Both CLI variants get the same
// recall instruction, and only the advertised tools can be called.
export async function endpoint(root: string, profile = join(root, "config")) {
  const requests: Payload[] = [];
  type Step = Call | ((requests: Payload[]) => Call);
  let script: Step[] = [];
  let reply: string | undefined;
  let unsolicited: Call | undefined;
  const server = createServer(async (req, res) => {
    if (req.url !== "/v1/chat/completions") return res.writeHead(404).end();
    let body = "";
    req.setEncoding("utf8");
    for await (const chunk of req) body += chunk;
    const payload: Payload = JSON.parse(body);
    requests.push(payload);
    const last = payload.messages.at(-1);
    const step = script.shift();
    const next = typeof step === "function" ? step(requests) : step;
    const call = next ? (payload.tools?.some(t => t.function.name === next.name) ? next : undefined) : unsolicited;
    if (!next) unsolicited = undefined;
    if (call && ["update", "forget"].includes(call.name) && last?.role === "tool") {
      // The second step uses the revision from this prompt's recall result.
      try {
        const [record] = JSON.parse(String(last.content));
        call.args = { ...call.args, id: record.id, revision: record.revision };
      } catch {
        return res.writeHead(400).end("Expected a recall result");
      }
    }
    const delta = call ? {
      role: "assistant", tool_calls: [{
        index: 0, id: "call_" + requests.length, type: "function",
        function: { name: call.name, arguments: JSON.stringify(call.args) },
      }],
    } : { role: "assistant", content: reply ?? (last?.role === "tool" ? last.content : "No result") };
    if (!call) reply = undefined;
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    for (const choice of [
      { index: 0, delta, finish_reason: null },
      { index: 0, delta: {}, finish_reason: call ? "tool_calls" : "stop" },
    ]) {
      const chunk = { id: "trial", object: "chat.completion.chunk", model: "script", choices: [choice] };
      res.write("data: " + JSON.stringify(chunk) + "\n\n");
    }
    res.end("data: [DONE]\n\n");
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw Error("No local port");
  writeFileSync(join(profile, "settings.json"), JSON.stringify({
    cacheWarming: "off", retry: { enabled: false }, compaction: { keepRecentTokens: 64 },
  }));
  writeFileSync(join(profile, "models.json"), JSON.stringify({
    providers: { trial: {
      api: "openai-completions", baseUrl: `http://127.0.0.1:${address.port}/v1`,
      apiKey: "synthetic", models: [{ id: "script" }],
    } },
  }));
  return {
    requests,
    force(call: Call) { unsolicited = call; },
    answer(text: string) { reply = text; },
    schedule(...calls: (Step | undefined)[]) { script = calls.filter((c): c is Step => !!c); },
    close() { server.close(); server.closeAllConnections(); },
  };
}

async function* records(stdout: NodeJS.ReadableStream) {
  let pending = "";
  stdout.setEncoding("utf8");
  for await (const chunk of stdout) {
    const lines = (pending + chunk).split("\n");
    pending = lines.pop()!;
    for (const line of lines) yield JSON.parse(line);
  }
}

export function startPi(root: string, extension = true, session?: string, launcher = false) {
  return spawnPi(root, extension ? "memory" : "none", session, launcher);
}

export function startProject(root: string) {
  return spawnPi(root, "project");
}

function spawnPi(root: string, mode: "memory" | "none" | "project", session?: string, launcher = false) {
  const resume = session ? ["--session", session] : [];
  const project = mode === "project";
  const entry = project ? "./integration/extension.ts" : "./extension.ts";
  const child = spawn(launcher ? fileURLToPath(new URL("./run.sh", import.meta.url)) : "pi", launcher ? [
    "--mode", "rpc", "--model", "trial/script", ...resume,
  ] : [
    "--mode", "rpc", "--model", "trial/script", "--offline", "--no-approve",
    "--no-mcp", "--no-context-files", "--no-extensions",
    "--no-skills", "--no-themes", "--no-prompt-templates",
    ...(project ? ["--tools", "read,edit,bash,recall,memory_read,memory_overview,remember,update,forget",
      "--skill", join(root, "work", skill)] : ["--no-builtin-tools"]),
    "--session-dir", join(root, "sessions"), "--agent-dir", join(root, "config"),
    ...resume,
    ...(mode === "none" ? [] : ["-e", fileURLToPath(new URL(entry, import.meta.url))]),
  ], {
    cwd: join(root, "work"), env: {
      PATH: process.env.PATH, HOME: root, TMPDIR: root, RILL_TRIAL_DIR: root, RILL_HOME: root,
      PI_CODING_AGENT_DIR: join(root, "config"), PI_OFFLINE: "1",
      ...(project && { RILL_KNOWLEDGE: join(root, "library"), RILL_DB: join(root, "memory.sqlite") }),
    },
  });
  return rpc(child);
}

export function rpc(child: ChildProcessWithoutNullStreams) {
  const events = records(child.stdout);
  const exited = once(child, "close");
  child.stderr.resume();
  return {
    async command(type: string, message?: string) {
      const timer = setTimeout(() => child.kill("SIGKILL"), 20000);
      try {
        child.stdin.write(JSON.stringify(type === "fork" ? { type, entryId: message } : { type, message }) + "\n");
        for (;;) {
          const { value: event, done } = await events.next();
          if (done) throw Error("Pi exited or timed out during " + type);
          if (event.type === "response") {
            if (!event.success) throw Error("Pi rejected " + type);
            if (type !== "prompt") return event.data;
          }
          if (event.type === "agent_settled") {
            if (event.aborted) throw Error("Aborted prompt");
            return;
          }
        }
      } finally {
        clearTimeout(timer);
      }
    },
    async close() {
      child.stdin.end();
      const timer = setTimeout(() => child.kill("SIGKILL"), 3000);
      await exited;
      clearTimeout(timer);
    },
  };
}
