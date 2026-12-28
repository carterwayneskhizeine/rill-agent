import {
	type AssistantMessage,
	createAssistantMessageEventStream,
	type Message,
	type Model,
	type ToolResultMessage,
	type UserMessage,
} from "@earendil-works/pi-ai";
import { obj, str } from "@earendil-works/pi-schema";
import { it } from "node:test";
import assert from "node:assert/strict";
import { agentLoop } from "@earendil-works/pi-agent-core";
import { runTurn } from "../src/turn.ts";

import type {
	AgentContext,
	AgentEvent,
	AgentLoopConfig,
	AgentMessage,
	AgentTool,
} from "@earendil-works/pi-agent-core";

function createUsage() {
	return {
		input: 0,
		output: 0,
		cacheRead: 0,
		cacheWrite: 0,
		totalTokens: 0,
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
	};
}

function createModel(): Model<"openai-responses"> {
	return {
		id: "mock",
		name: "mock",
		api: "openai-responses",
		provider: "openai",
		baseUrl: "https://example.invalid",
		reasoning: false,
		input: ["text"],
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
		contextWindow: 8192,
		maxTokens: 2048,
	};
}

function createAssistantMessage(
	content: AssistantMessage["content"],
	stopReason: AssistantMessage["stopReason"] = "stop",
): AssistantMessage {
	return {
		role: "assistant",
		content,
		api: "openai-responses",
		provider: "openai",
		model: "mock",
		usage: createUsage(),
		stopReason,
		timestamp: Date.now(),
	};
}

function createUserMessage(text: string): UserMessage {
	return {
		role: "user",
		content: text,
		timestamp: Date.now(),
	};
}

// Simple identity converter for tests - just passes through standard messages
function identityConverter(messages: AgentMessage[]): Message[] {
	return messages.filter(
		(m) => m.role === "system" || m.role === "user" || m.role === "assistant" || m.role === "toolResult",
	) as Message[];
}

/** Run one turn whose assistant message calls `tool` three times, then a final text turn. */
async function runToolBatch(
	tool: AgentTool,
	config: Partial<AgentLoopConfig>,
	signal: AbortSignal,
): Promise<{ events: AgentEvent[]; messages: AgentMessage[] }> {
	const context: AgentContext = { messages: [], tools: [tool] };
	let callIndex = 0;
	const stream = agentLoop(
		[createUserMessage("run three")],
		context,
		{ model: createModel(), convertToLlm: identityConverter, ...config },
		signal,
		() => {
			const mockStream = createAssistantMessageEventStream();
			queueMicrotask(() => {
				if (callIndex === 0) {
					const message = createAssistantMessage(
						["first", "second", "third"].map((value, index) => ({
							type: "toolCall" as const,
							id: `tool-${index + 1}`,
							name: tool.name,
							arguments: { value },
						})),
						"toolUse",
					);
					mockStream.push({ type: "done", reason: "toolUse", message });
				} else {
					const message = createAssistantMessage([], "aborted");
					mockStream.push({ type: "error", reason: "aborted", error: message });
				}
				callIndex++;
			});
			return mockStream;
		},
	);
	const events: AgentEvent[] = [];
	for await (const event of stream) events.push(event);
	return { events, messages: await stream.result() };
}

function toolResultTexts(messages: AgentMessage[]): Array<[string, string]> {
	return messages.flatMap((message) =>
		message.role === "toolResult"
			? [[message.toolCallId, message.content.map((block) => (block.type === "text" ? block.text : "")).join("")]]
			: [],
	);
}

function toolEventIds(events: AgentEvent[], type: "tool_execution_start" | "tool_execution_end"): string[] {
	return events.flatMap((event) => (event.type === type ? [event.toolCallId] : []));
}

it("should handle tool calls and results", async () => {
	const toolSchema = obj({ value: str() });
	const executed: string[] = [];
	const toolUsage = {
		input: 1,
		output: 2,
		cacheRead: 3,
		cacheWrite: 4,
		totalTokens: 10,
		cost: { input: 0.1, output: 0.2, cacheRead: 0.3, cacheWrite: 0.4, total: 1 },
	};
	const patchedToolUsage = {
		input: 5,
		output: 6,
		cacheRead: 7,
		cacheWrite: 8,
		totalTokens: 26,
		cost: { input: 0.5, output: 0.6, cacheRead: 0.7, cacheWrite: 0.8, total: 2.6 },
	};
	let observedToolUsage: typeof toolUsage | undefined;
	const tool: AgentTool<typeof toolSchema, { value: string }> = {
		name: "echo",
		label: "Echo",
		description: "Echo tool",
		parameters: toolSchema,
		async execute(_toolCallId, params) {
			executed.push(params.value);
			return {
				content: [{ type: "text", text: `echoed: ${params.value}` }],
				details: { value: params.value },
				usage: toolUsage,
			};
		},
	};

	const context: AgentContext = {
		messages: [],
		tools: [tool],
	};

	const userPrompt: AgentMessage = createUserMessage("echo something");

	const config: AgentLoopConfig = {
		model: createModel(),
		convertToLlm: identityConverter,
		afterToolCall: async ({ result }) => {
			observedToolUsage = result.usage;
			return { usage: patchedToolUsage };
		},
	};

	let callIndex = 0;
	const streamFn = () => {
		const stream = createAssistantMessageEventStream();
		queueMicrotask(() => {
			if (callIndex === 0) {
				// First call: return tool call
				const message = createAssistantMessage(
					[{ type: "toolCall", id: "tool-1", name: "echo", arguments: { value: "hello" } }],
					"toolUse",
				);
				stream.push({ type: "done", reason: "toolUse", message });
			} else {
				// Second call: return final response
				const message = createAssistantMessage([{ type: "text", text: "done" }]);
				stream.push({ type: "done", reason: "stop", message });
			}
			callIndex++;
		});
		return stream;
	};

	const events: AgentEvent[] = [];
	const stream = agentLoop([userPrompt], context, config, undefined, streamFn);

	for await (const event of stream) {
		events.push(event);
	}

	// Tool should have been executed
	assert.deepEqual(executed, ["hello"]);

	// Should have tool execution events
	const toolStart = events.find((e) => e.type === "tool_execution_start");
	const toolEnd = events.find((e) => e.type === "tool_execution_end");
	assert.ok(toolStart);
	assert.ok(toolEnd);
	if (toolEnd?.type === "tool_execution_end") {
		assert.deepEqual(toolEnd.isError, false);
	}
	assert.deepEqual(observedToolUsage, toolUsage);
	const messages = await stream.result();
	const toolResult = messages.find((message) => message.role === "toolResult");
	assert.deepEqual(toolResult?.role === "toolResult" ? toolResult.usage : undefined, patchedToolUsage);
});
it("should not execute tool calls from a length-truncated assistant message", async () => {
	const toolSchema = obj({ value: str() });
	const executed: string[] = [];
	const tool: AgentTool<typeof toolSchema, { value: string }> = {
		name: "echo",
		label: "Echo",
		description: "Echo tool",
		parameters: toolSchema,
		async execute(_toolCallId, params) {
			executed.push(params.value);
			return {
				content: [{ type: "text", text: `echoed: ${params.value}` }],
				details: { value: params.value },
			};
		},
	};

	const context: AgentContext = {
		messages: [],
		tools: [tool],
	};

	const config: AgentLoopConfig = {
		model: createModel(),
		convertToLlm: identityConverter,
	};

	let callIndex = 0;
	const streamFn = () => {
		const stream = createAssistantMessageEventStream();
		queueMicrotask(() => {
			if (callIndex === 0) {
				// Output hit the token limit mid tool call. The salvage parser can
				// produce arguments that validate but are silently truncated, so
				// nothing in this message may execute.
				const message = createAssistantMessage(
					[{ type: "toolCall", id: "tool-1", name: "echo", arguments: { value: "hel" } }],
					"length",
				);
				stream.push({ type: "done", reason: "length", message });
			} else {
				const message = createAssistantMessage([{ type: "text", text: "done" }]);
				stream.push({ type: "done", reason: "stop", message });
			}
			callIndex++;
		});
		return stream;
	};

	const events: AgentEvent[] = [];
	const stream = agentLoop([createUserMessage("echo something")], context, config, undefined, streamFn);
	for await (const event of stream) {
		events.push(event);
	}

	// The tool must never execute with potentially truncated arguments.
	assert.deepEqual(executed, []);

	const toolEnd = events.find((e) => e.type === "tool_execution_end");
	assert.ok(toolEnd);
	if (toolEnd?.type === "tool_execution_end") {
		assert.deepEqual(toolEnd.isError, true);
		const text = toolEnd.result.content.find((c: { type: string }) => c.type === "text");
		assert.match(text && "text" in text ? text.text : "", /output token limit/);
	}

	// The loop continues so the model can re-issue the tool call.
	assert.deepEqual(callIndex, 2);
	const messages = await stream.result();
	assert.deepEqual(messages[messages.length - 1].role, "assistant");
});
it("answers every tool call of a sequential batch aborted mid-batch", async () => {
	const toolSchema = obj({ value: str() });
	const controller = new AbortController();
	const executed: string[] = [];
	const tool: AgentTool<typeof toolSchema, { value: string }> = {
		name: "slow",
		label: "Slow",
		description: "Slow tool",
		parameters: toolSchema,
		executionMode: "sequential",
		async execute(_toolCallId, params) {
			executed.push(params.value);
			// The user aborts while the first call runs.
			controller.abort();
			throw new Error("interrupted");
		},
	};

	const { events, messages } = await runToolBatch(tool, {}, controller.signal);

	assert.deepEqual(executed, ["first"]);
	assert.deepEqual(toolResultTexts(messages), [
		["tool-1", "interrupted"],
		["tool-2", "Operation aborted"],
		["tool-3", "Operation aborted"],
	]);
	assert.deepEqual(toolEventIds(events, "tool_execution_start"), ["tool-1", "tool-2", "tool-3"]);
	assert.deepEqual(toolEventIds(events, "tool_execution_end"), ["tool-1", "tool-2", "tool-3"]);
});

for (const scenario of ["cancel", "duplicate ID", "over budget"]) {
	it(`Rill stops the workspace batch on ${scenario} without requesting another reply`, async () => {
		const controller = new AbortController();
		const executed: string[] = [];
		const tool: AgentTool = {
			name: "check", label: "Check", description: "Test cancellation",
			parameters: obj({ value: str() }),
			async execute(id) {
				executed.push(id);
				controller.abort();
				throw new Error("private failure");
			},
		};
		const calls = Array.from({ length: scenario === "over budget" ? 9 : 3 }, (_, i) => ({
			type: "toolCall" as const, name: tool.name,
			id: scenario === "duplicate ID" ? "same" : String(i), arguments: { value: String(i) },
		}));
		const saved: Message[] = [];
		const result = await runTurn({
			list: () => [],
			open: () => ({
				selected: createModel(),
				stream() {
					const stream = createAssistantMessageEventStream();
					stream.push({ type: "done", reason: "toolUse", message: createAssistantMessage(calls, "toolUse") });
					return stream;
				},
			}),
		}, {
			model: "mock", prompt: "test", sessionId: "test", signal: controller.signal,
			maxCalls: scenario === "over budget" ? 8 : undefined,
			onMessage: message => saved.push(message),
		}, () => {}, [tool]);

		assert.deepEqual(saved.map(m => m.role), scenario === "cancel"
			? ["user", "assistant", "toolResult", "toolResult", "toolResult"] : ["user"]);
		assert.deepEqual(toolResultTexts(saved).map(([id]) => id), scenario === "cancel" ? ["0", "1", "2"] : []);
		assert.equal(result.modelCalls, 1);
		assert.equal(result.reason, scenario === "cancel" ? "aborted" : "error");
		assert.deepEqual(executed, scenario === "cancel" ? ["0"] : []);
		assert.deepEqual(result.toolResults.map(r => r.status), scenario === "cancel" ? ["error", "blocked", "blocked"] : []);
		assert.doesNotMatch(JSON.stringify(result), /private failure/);
	});
}

it("finishes ten distinct file checks across eleven requests without a default call limit", async () => {
	const seen: string[] = [];
	const parameters = obj({ path: str() });
	const read: AgentTool<typeof parameters> = {
		name: "read", label: "Read", description: "Inspect a synthetic file", parameters,
		async execute(_, { path }) {
			seen.push(path);
			return { content: [{ type: "text", text: path }], details: {} };
		},
	};
	const result = await runTurn({
		list: () => [],
		open: () => ({
			selected: createModel(),
			stream() {
				const stream = createAssistantMessageEventStream();
				const id = String(seen.length);
				const message = seen.length < 10
					? createAssistantMessage([{ type: "toolCall", name: "read", id, arguments: { path: id + ".txt" } }], "toolUse")
					: createAssistantMessage([{ type: "text", text: "Done" }]);
				stream.push({ type: "done", reason: seen.length < 10 ? "toolUse" : "stop", message });
				return stream;
			},
		}),
	}, { model: "mock", prompt: "check files", sessionId: "test", signal: AbortSignal.timeout(5000) }, () => {}, [read]);
	assert.equal(result.reason, "stop");
	assert.equal(result.modelCalls, 11);
	assert.equal(result.toolCalls, 10);
	assert.equal(new Set(seen).size, 10);
});
