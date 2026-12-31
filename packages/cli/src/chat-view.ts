import type { FileHandle } from "node:fs/promises";
import { fileSearch } from "./files.ts";
import { AssistantMessageComponent, UserMessageComponent, copyToClipboard, initTheme } from "@earendil-works/pi-coding-agent";
import type { AssistantMessage } from "@earendil-works/pi-ai";
import { credentialFilter } from "../../ai/src/auth.ts";
import { toolBlock } from "./tool-view.ts";
import {
  CURSOR_MARKER, CombinedAutocompleteProvider, Container, Editor, Input, Loader, Markdown, SelectList, Text,
  Spacer, wrapTextWithAnsi, matchesKey, renderFakeCursor, stripTerminalSequences, truncateToWidth, visibleWidth,
  type Component, type EditorTheme, type MarkdownTheme, type SelectItem, type TUI,
} from "@earendil-works/pi-tui";
import type { SessionView } from "../../agent/src/session.ts";
import { completedTool, type ToolProgress, type TurnProgress } from "../../agent/src/turn.ts";
import { Welcome, useColor } from "./brand.ts";
import { statusLines, type ChatStatus } from "./status.ts";

export const commands = [
  { name: "new", description: "Start a new conversation" },
  { name: "copy", description: "Copy the last reply as Markdown" },
  { name: "tasks", description: "List tasks, filter with group NAME, inspect, cancel or resume" },
  { name: "resume", description: "Open a saved conversation" },
  { name: "permissions", description: "Choose Ask for approval, Approve for me, Full Access or Read Only" },
  { name: "model", description: "Choose a model from the catalog" },
  { name: "thinking", description: "Choose the reasoning level for this model" },
  { name: "login", description: "Save or replace a provider API key" },
  { name: "logout", description: "Remove a local provider API key" },
  { name: "suggestions", description: "Show or turn suggestions on or off" },
  { name: "name", description: "<name> Save a conversation name" },
  { name: "rename", description: "<name> Change the conversation name" },
  { name: "tree", description: "Browse branches and messages" },
  { name: "fork", description: "Start a branch at a completed reply" },
  { name: "clone", description: "Branch at the latest completed reply" },
  { name: "compact", description: "[instructions] Summarize earlier messages" },
  { name: "export", description: "[file.md] Save Markdown in ~/.rill/exports" },
  { name: "trust", description: "[on|off] Manage saved project trust" },
  { name: "reload", description: "Refresh project instructions, Skills and file suggestions" },
  { name: "settings", description: "Choose chat settings" },
  { name: "changelog", description: "Read local Rill changes" },
  { name: "quit", description: "Leave chat" },
  { name: "session", description: "Show session, permissions, model and usage details" },
  { name: "mcp", description: "Show the local MCP server and its tools" },
  { name: "skills", description: "List project instructions and available Skills" },
  { name: "skill", description: "Select a Skill for the next message" },
  { name: "help", description: "Show commands and keys" },
  { name: "exit", description: "Leave chat" },
];

const plain = (text: string) => stripTerminalSequences(text).replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, "");
const identity = (text: string) => text;
const color = useColor();
const bold = color ? (text: string) => `\x1b[1m${text}\x1b[22m` : identity;
const dim = color ? (text: string) => `\x1b[2m${text}\x1b[22m` : identity;
const accent = color ? (text: string) => `\x1b[36m${text}\x1b[39m` : identity;
const listTheme = {
  selectedPrefix: accent, selectedText: bold, description: dim, scrollInfo: dim, noMatch: dim,
};
const editorTheme: EditorTheme = { borderColor: dim, selectList: listTheme };
const markdownTheme: MarkdownTheme = {
  heading: bold, link: accent, linkUrl: dim, code: accent, codeBlock: identity, codeBlockBorder: dim,
  quote: dim, quoteBorder: dim, hr: dim, listBullet: accent, bold,
  italic: color ? (text: string) => `\x1b[3m${text}\x1b[23m` : identity,
  strikethrough: color ? (text: string) => `\x1b[9m${text}\x1b[29m` : identity,
  underline: color ? (text: string) => `\x1b[4m${text}\x1b[24m` : identity,
  resolveLink: () => undefined,
};

// Only the bundled theme. Rill owns the editor, keybindings and session.
initTheme("dark", false);

export function displayFilter() {
  const hide = credentialFilter();
  return (value: string) => hide(plain(value).replaceAll("\t", "    ")
    .replace(/[\u202a-\u202e\u2066-\u2069]/g, "")
    .replace(/-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-]*PRIVATE KEY-----|$)/g, "[hidden]")
    .replace(/(?:authorization|cookie|api[_-]?key|password|secret|token|credential)["']?\s*[:=]\s*[^\n]*/gi, "[hidden]")
    .replace(/\b(?:bearer\s+\S+|sk-[\w-]{12,}|gh[pousr]_\w+)/gi, "[hidden]"));
}

function messageText(content: string | readonly { type: string; text?: string }[]) {
  if (typeof content === "string") return content;
  return content.flatMap(part => part.type === "text" ? [part.text ?? ""] : []).join("");
}

function promptBlock(prompt: string, paint = color): Component {
  const body = new UserMessageComponent(plain(prompt).replaceAll("\t", "    "), markdownTheme, 2);
  let cached: { width: number; lines: string[] } | undefined;
  return {
    invalidate() { cached = undefined; body.invalidate(); },
    render(width) {
      if (cached?.width === width) return cached.lines;
      const rows = body.render(Math.max(5, width - 2)).map(line => stripTerminalSequences(line));
      const lines = ["", ...rows.map(line => paint ? " \x1b[30;107m" + line + "\x1b[0m" : " │ " + line.slice(2).trimEnd())];
      cached = { width, lines };
      return lines;
    },
  };
}

export function promptLines(prompt: string, width: number, paint = color) {
  return promptBlock(prompt, paint).render(width);
}

class Reply extends AssistantMessageComponent {
  override render(width: number) {
    const rows = super.render(width);
    return color ? rows : rows.map(line => stripTerminalSequences(line));
  }
}

class SecretInput extends Input {
  override render(width: number) {
    return [truncateToWidth(" API key (hidden) · Enter save · Esc cancel", width, "…")];
  }
}

class ComposerEditor extends Editor {
  suggestion?: string;
  placeholder = "Ask Rill anything";

  override render(width: number): string[] {
    const lines = super.render(width);
    if (!lines.length) return lines;
    let bottom = -1;
    for (let index = 1; index < lines.length; index++) {
      const bare = stripTerminalSequences(lines[index]).trimStart();
      if (bare.startsWith("─") || bare.startsWith("↑") || bare.startsWith("↓")) {
        bottom = index;
        break;
      }
    }
    if (bottom === -1) return lines;
    const empty = this.getText() === "";
    const result: string[] = [];
    if (this.suggestion !== undefined && empty) {
      result.push(truncateToWidth(dim("Suggested next message · Tab accept"), width, "…"));
    }
    result.push(lines[0]);
    if (empty && bottom === 2) {
      const text = this.suggestion ?? this.placeholder;
      result.push(this.emptyLine(width, text, this.suggestion !== undefined));
    } else {
      let first = true;
      for (let index = 1; index < bottom; index++) {
        let line = lines[index];
        if (first && line.startsWith("  ")) {
          line = accent("› ") + line.slice(2);
          first = false;
        }
        result.push(line);
      }
    }
    for (let index = bottom; index < lines.length; index++) result.push(lines[index]);
    return result;
  }

  private emptyLine(width: number, text: string, suggestion: boolean) {
    const available = Math.max(0, width - 2);
    const fitted = truncateToWidth(text, available, "…");
    const parts = [...fitted];
    const first = parts.shift() ?? " ";
    const style = suggestion ? identity : dim;
    const cursor = renderFakeCursor(style(first));
    const rest = style(parts.join(""));
    const padding = " ".repeat(Math.max(0, available - visibleWidth(fitted)));
    return accent("› ") + CURSOR_MARKER + cursor + rest + padding;
  }
}

class StatusBar implements Component {
  private status?: ChatStatus;

  setStatus(status: ChatStatus) {
    this.status = status;
  }

  invalidate() {}

  render(width: number): string[] {
    if (!this.status) return [];
    return statusLines(this.status, width).map(line => dim(line));
  }
}

export class ChatView {
  private transcript = new Container();
  private input = new Container();
  private status = new Container();
  private bar = new StatusBar();
  private reply?: AssistantMessageComponent;
  private tools = new Map<string, ReturnType<typeof toolBlock>>();
  thinkingExpanded = true;
  toolExpanded = false;
  private details: (() => void)[] = [];
  private safe = displayFilter();
  private loader?: Loader;
  private editor!: ComposerEditor;
  private submitting = true;
  private choosing = false;
  private suggestion?: string;
  private autocomplete: CombinedAutocompleteProvider;
  private screen: TUI;
  private workspace: string;
  private submit: (text: string) => void;

  private search: ReturnType<typeof fileSearch>;
  private root: FileHandle;

  reloadFiles() { this.search = fileSearch(this.root); }

  constructor(screen: TUI, workspace: string, submit: (text: string) => void, root: FileHandle) {
    this.root = root;
    this.search = fileSearch(root);
    this.screen = screen;
    this.workspace = workspace;
    this.submit = submit;
    this.autocomplete = new CombinedAutocompleteProvider(commands, workspace);
    for (const component of [this.transcript, this.status, this.input, this.bar]) screen.addChild(component);
  }

  showSession(session?: SessionView) {
    this.transcript.clear();
    this.details = [];
    if (session) this.safe = displayFilter();
    this.reply = undefined;
    this.tools.clear();
    this.suggestion = undefined;
    this.choosing = false;
    this.transcript.addChild(new Welcome(
      session?.summary || session?.messages.length ? "compact" : "full"));
    this.editor = new ComposerEditor(this.screen, editorTheme, { paddingX: 2 });
    this.editor.onSubmit = this.submit;
    this.editor.disableSubmit = !this.submitting;
    this.editor.onChange = () => this.refreshComposer();
    this.editor.setAutocompleteProvider({
      triggerCharacters: ["@", "/"],
      getSuggestions: (lines, row, column, options) => {
        if (!lines[0].startsWith("/")) return this.search(lines[row].slice(0, column), options.signal);
        if (row !== 0 || !/^\/[a-z]*$/.test(lines[row].slice(0, column))) return Promise.resolve(null);
        return this.autocomplete.getSuggestions(lines, row, column, { ...options, force: false });
      },
      applyCompletion: this.autocomplete.applyCompletion.bind(this.autocomplete),
      shouldTriggerFileCompletion: () => false,
    });
    this.focusEditor();
    if (session?.summary) this.appendMarkdown("Earlier turns compacted", session.summary);
    const calls = new Map<string, unknown>();
    for (const message of session?.messages ?? []) {
      if (message.role === "user") {
        calls.clear();
        this.addPrompt(messageText(message.content));
      } else if (message.role === "assistant") {
        this.assistant(message, true);
        for (const part of message.content) if (part.type === "toolCall") calls.set(part.id, part.arguments);
      } else {
        const result = completedTool(message.toolName, message.toolCallId, message.isError, message.durationMs, message);
        this.tool({ ...result, args: calls.get(message.toolCallId) });
        calls.delete(message.toolCallId);
      }
    }
    this.refreshComposer();
    this.screen.requestRender();
  }

  private appendMarkdown(label: string, text: string) {
    this.transcript.addChild(new Spacer(1));
    this.transcript.addChild(new Text(bold(label), 1, 0));
    const body = new Markdown(this.safe(text), 1, 0, markdownTheme);
    this.transcript.addChild(body);
    return body;
  }

  addPrompt(prompt: string, live = false) {
    if (live) this.safe = displayFilter();
    const text = this.safe(prompt);
    this.transcript.addChild(promptBlock(text));
    this.editor.addToHistory(text);
  }

  notice(message: string) {
    this.transcript.addChild(new Text(this.safe(message), 1, 0));
    this.screen.requestRender();
  }

  setSubmitting(enabled: boolean) {
    this.submitting = enabled;
    this.editor.disableSubmit = !enabled;
    this.refreshComposer();
  }

  restoreDraft(prompt: string) {
    if (!this.editor.getText()) this.editor.setText(prompt);
  }

  setSuggestion(text?: string) {
    this.suggestion = text && this.safe(text) === text ? text : undefined;
    this.refreshComposer();
  }

  clearSuggestion() {
    this.setSuggestion(undefined);
  }

  canAcceptSuggestion() {
    return this.suggestion !== undefined && this.suggestionVisible();
  }

  acceptSuggestion() {
    if (!this.canAcceptSuggestion() || this.suggestion === undefined) return false;
    this.editor.setText(this.suggestion);
    this.refreshComposer();
    return true;
  }

  private suggestionVisible() {
    return this.submitting && !this.choosing && this.editor !== undefined && this.editor.getText() === "";
  }

  private refreshComposer() {
    if (!this.editor) return;
    this.editor.suggestion = this.suggestionVisible() ? this.suggestion : undefined;
    this.editor.invalidate();
    this.screen.requestRender();
  }

  private focusEditor() {
    this.choosing = false;
    this.input.clear();
    this.input.addChild(this.editor);
    this.screen.setFocus(this.editor);
    this.refreshComposer();
  }

  secret(provider: string, save: (value: string) => void) {
    this.choosing = true;
    const field = new SecretInput();
    field.onEscape = () => this.focusEditor();
    field.onSubmit = value => { this.focusEditor(); save(value); };
    this.input.clear();
    this.input.addChild(new Text(provider, 1, 0));
    this.input.addChild(field);
    this.screen.setFocus(field);
    this.screen.requestRender();
  }

  safeText(text: string) {
    return this.safe(text);
  }

  cancelChoice() {
    if (this.choosing) this.focusEditor();
  }

  choose(title: string, items: SelectItem[], select: (item: SelectItem) => void, filter?: string,
      cancel?: () => void, selected?: string, searchLabels = false) {
    this.choosing = true;
    this.refreshComposer();
    const panel = new Container();
    let list = new SelectList(items, 6, listTheme);
    const results = new Container();
    const bind = () => {
      list.onCancel = () => { this.focusEditor(); cancel?.(); };
      list.onSelect = item => { this.focusEditor(); select(item); };
      results.clear();
      results.addChild(list);
    };
    bind();
    if (selected !== undefined) {
      const index = items.findIndex(item => item.value === selected);
      if (index >= 0) list.setSelectedIndex(index);
    }
    const keys = ["up", "down", "pageUp", "pageDown", "enter", "escape"] as const;
    panel.addChild(new Text(title, 1, 0));
    let focus: SelectList | Input = list;
    if (filter !== undefined) {
      const search = new Input({ prompt: "Filter: " });
      search.setValue(filter);
      const apply = (text: string) => {
        if (!searchLabels) return list.setFilter(text);
        const query = text.toLowerCase();
        const matches = items.filter(item => item.label.toLowerCase().includes(query));
        const exact = matches.findIndex(item => item.value === query);
        if (exact > 0) matches.unshift(...matches.splice(exact, 1));
        list = new SelectList(matches, 6, listTheme);
        bind();
      };
      apply(filter);
      panel.addChild(search);
      focus = search;
      const readKey = search.handleInput.bind(search);
      search.handleInput = key => {
        if (keys.some(name => matchesKey(key, name))) list.handleInput(key);
        else {
          const previous = search.getValue();
          readKey(key);
          if (previous !== search.getValue()) apply(search.getValue());
        }
      };
    }
    panel.addChild(results);
    // Pi clips long labels and hides the description column on phones.
    panel.addChild({
      invalidate() {},
      render(width) {
        const item = list.getSelectedItem();
        if (!item || ((!item.description || width > 40) && visibleWidth(item.label) <= width - 4)) return [];
        const text = [item.label, item.description].filter(Boolean).join(" · ");
        return wrapTextWithAnsi(text, Math.max(1, width - 2)).map(line => " " + dim(line));
      },
    });
    this.input.clear();
    this.input.addChild(panel);
    this.screen.setFocus(focus);
    this.screen.requestRender();
  }

  setStatus(status: ChatStatus) {
    this.bar.setStatus(status);
    this.screen.requestRender();
  }

  busy(message: string) {
    if (this.loader) this.loader.setMessage(message);
    else {
      this.loader = new Loader(this.screen, accent, identity, message);
      this.status.clear();
      this.status.addChild(this.loader);
    }
    this.screen.requestRender();
  }

  stopProgress() {
    this.loader?.stop();
    this.loader = undefined;
  }

  ready() {
    this.stopProgress();
    this.status.clear();
    this.status.addChild(new Spacer(1));
    this.status.addChild(new Text(dim("Ready · @ file · / commands"), 1, 0));
    this.screen.requestRender();
  }

  async copyLastReply(session?: SessionView) {
    const reply = session?.messages.findLast(message =>
      message.role === "assistant" && message.stopReason === "stop" && messageText(message.content).trim());
    if (!reply) {
      this.notice("No reply to copy in this conversation.");
      return;
    }
    try {
      await copyToClipboard(this.safe(messageText(reply.content)));
      this.notice("Sent the last reply to the clipboard.");
    } catch (error) {
      this.notice("Could not copy the reply. " + (error instanceof Error ? error.message : "Check clipboard access."));
    }
  }

  toggleDetails() {
    const expand = !(this.thinkingExpanded && this.toolExpanded);
    this.thinkingExpanded = expand;
    this.toolExpanded = expand;
    this.refreshDetails();
  }

  refreshDetails() {
    for (const update of this.details) update();
    this.screen.requestRender();
  }

  private assistant(message: AssistantMessage, done: boolean) {
    const content: AssistantMessage["content"] = [];
    for (const part of message.content) {
      if (part.type === "text") content.push({ type: "text", text: this.safe(part.text) });
      if (part.type === "thinking" && !part.redacted && part.thinking.trim()) {
        content.push({ type: "thinking", thinking: this.safe(part.thinking) });
      }
    }
    const thinking = content.some(part => part.type === "thinking");
    const requested = message.thinkingLevel && message.thinkingLevel !== "off";
    const noThinking = done && !thinking &&
      (requested || message.usage.reasoning || message.content.some(part => part.type === "thinking"));
    if (!content.length && !this.reply) {
      if (noThinking) this.notice("No visible thinking returned.");
      return;
    }
    if (!this.reply) {
      const block = new Reply(undefined, !this.thinkingExpanded, markdownTheme, "Thinking……");
      this.reply = block;
      this.transcript.addChild(block);
      this.details.push(() => block.setHideThinkingBlock(!this.thinkingExpanded));
    }
    if (done && thinking) this.reply.setHiddenThinkingLabel("Thinking…… ▸ Expand · Ctrl+O");
    this.reply.updateContent({ ...message, content, errorMessage: undefined, diagnostics: undefined }, !done);
    if (noThinking) this.notice("No visible thinking returned.");
    if (done) this.reply = undefined;
  }

  private tool(event: ToolProgress) {
    const current = this.tools.get(event.id);
    if (current) current.update(event);
    else {
      const item = toolBlock(this.screen, this.workspace, event, this.safe);
      this.transcript.addChild(item.block);
      this.details.push(() => item.block.setExpanded(this.toolExpanded));
      if (this.toolExpanded) item.block.setExpanded(true);
      this.tools.set(event.id, item);
    }
    if (event.status !== "running" && event.status !== "checking") this.tools.delete(event.id);
  }

  progress(event: Exclude<TurnProgress, { type: "usage" }>, cancelled: boolean) {
    switch (event.type) {
      case "thinking_end":
        this.reply?.setHiddenThinkingLabel("Thinking…… ▸ Expand · Ctrl+O");
        break;
      case "thinking":
      case "text":
      case "reply_end":
        this.assistant(event.message, event.type === "reply_end");
        break;
      case "tool":
        this.tool(event);
        break;
      case "compaction":
        if (event.status === "complete") {
          this.notice(`Compacted earlier turns (${event.report.tokensBefore} → ${event.report.tokensAfter} estimated tokens).`);
        }
        if (!cancelled) this.busy(event.status === "running" ? "Compacting earlier turns…" : "Waiting for the model…");
        break;
    }
    this.screen.requestRender();
  }

  settle() {
    this.reply?.setHiddenThinkingLabel("Thinking…… ▸ Interrupted");
    this.reply = undefined;
    for (const item of this.tools.values()) item.interrupt();
    this.tools.clear();
  }
}
