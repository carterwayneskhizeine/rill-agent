import {
  CURSOR_MARKER, CombinedAutocompleteProvider, Container, Editor, Input, Loader, Markdown, SelectList, Text,
  Spacer, wrapTextWithAnsi, matchesKey, renderFakeCursor, stripTerminalSequences, truncateToWidth, visibleWidth,
  type Component, type EditorTheme, type MarkdownTheme, type SelectItem, type TUI,
} from "@earendil-works/pi-tui";
import type { SessionView } from "../../agent/src/session.ts";
import { skillToolDetail } from "../../agent/src/resources.ts";
import { toolOutcome, type ToolStatus, type TurnProgress } from "../../agent/src/turn.ts";
import { Welcome, useColor } from "./brand.ts";
import { statusLines, type ChatStatus } from "./status.ts";

export const commands = [
  { name: "new", description: "Start a new conversation" },
  { name: "resume", description: "Open a saved conversation" },
  { name: "model", description: "Choose a model from the catalog" },
  { name: "thinking", description: "Choose the reasoning level for this model" },
  { name: "thinning", description: "Alias for /thinking" },
  { name: "login", description: "Save or replace a provider API key" },
  { name: "logout", description: "Remove a local provider API key" },
  { name: "suggestions", description: "Show or turn suggestions on or off" },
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

const toolLabels = { checking: "Checking", running: "Running", ok: "Succeeded", error: "Failed", blocked: "Denied" };

function toolLine(name: string, status: ToolStatus | "interrupted", exitCode?: number, denied?: boolean, detail?: string) {
  const label = status === "interrupted" ? "Interrupted" :
    status === "error" && denied ? "Denied" : toolLabels[status];
  return `Tool ${truncateToWidth(plain(name).replace(/\s+/g, " "), 64, "…")} · ${label}` +
    (detail ? ` · ${truncateToWidth(plain(detail).replace(/\s+/g, " "), 120, "…")}` : "") +
    (Number.isInteger(exitCode) ? ` (exit ${exitCode})` : "");
}

function messageText(content: string | readonly { type: string; text?: string }[]) {
  if (typeof content === "string") return content;
  return content.flatMap(part => part.type === "text" ? [part.text ?? ""] : []).join("");
}

export function promptLines(prompt: string, width: number, paint = color) {
  const inner = Math.max(1, width - 6);
  return ["", ...wrapTextWithAnsi(plain(prompt).replaceAll("\t", "    "), inner).map(line => {
    const content = truncateToWidth(line, inner, "");
    if (!paint) return " │ " + content;
    const pad = " ".repeat(inner - visibleWidth(content) + 2);
    return " \x1b[30;107m  " + content + pad + "\x1b[0m";
  })];
}

class SecretInput extends Input {
  override render(width: number) {
    return [truncateToWidth(" API key (hidden) · Enter save · Esc cancel", width, "…")];
  }
}

class ComposerEditor extends Editor {
  suggestion?: string;
  placeholder = "Send a message…";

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
    return statusLines(this.status, width);
  }
}

export class ChatView {
  private transcript = new Container();
  private input = new Container();
  private status = new Container();
  private bar = new StatusBar();
  private reply?: { body: Markdown; text: string };
  private tools = new Map<string, { row: Text; name: string; status: ToolStatus; denied?: boolean; detail?: string }>();
  private lastTool?: Text;
  private reads?: { row: Text; count: number };
  private loader?: Loader;
  private editor!: ComposerEditor;
  private submitting = true;
  private choosing = false;
  private suggestion?: string;
  private autocomplete: CombinedAutocompleteProvider;
  private screen: TUI;
  private workspace: string;
  private submit: (text: string) => void;

  constructor(screen: TUI, workspace: string, submit: (text: string) => void) {
    this.screen = screen;
    this.workspace = workspace;
    this.submit = submit;
    this.autocomplete = new CombinedAutocompleteProvider(commands, workspace);
    for (const component of [this.transcript, this.status, this.input, this.bar]) screen.addChild(component);
  }

  showSession(session?: SessionView) {
    this.transcript.clear();
    this.reads = undefined;
    this.lastTool = undefined;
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
      getSuggestions: (lines, row, column, options) => {
        if (row !== 0 || !/^\/[a-z]*$/.test(lines[row].slice(0, column))) return Promise.resolve(null);
        return this.autocomplete.getSuggestions(lines, row, column, { ...options, force: false });
      },
      applyCompletion: this.autocomplete.applyCompletion.bind(this.autocomplete),
      shouldTriggerFileCompletion: () => false,
    });
    this.focusEditor();
    if (session?.summary) this.appendMarkdown("Earlier turns compacted", session.summary);
    for (const message of session?.messages ?? []) {
      if (message.role === "toolResult") {
        const denied = !message.toolName.startsWith("mcp__") && message.isError && /\bDenied\./.test(messageText(message.content));
        const exitCode = message.toolName === "bash" ? (message.details as { exitCode?: unknown } | undefined)?.exitCode : undefined;
        const mcp = message.details as { mcp?: unknown; unknown?: boolean } | undefined;
        const detail = message.toolName === "skill" ? skillToolDetail(message.details) :
          message.toolName.startsWith("mcp__") && typeof mcp?.mcp === "string"
            ? mcp.mcp + (mcp.unknown ? " · Outcome unknown" : "") : undefined;
        const row = this.toolRow(message.toolName);
        row.setText(toolLine(message.toolName, toolOutcome(message.isError, message.durationMs),
          typeof exitCode === "number" && Number.isInteger(exitCode) ? exitCode : undefined, denied, detail));
        if (message.toolName === "read" && !message.isError) this.groupReads(row);
      } else {
        const text = messageText(message.content);
        if (message.role === "user") this.addPrompt(text);
        if (message.role === "assistant" && text) this.appendMarkdown("Rill", text);
      }
    }
    this.refreshComposer();
    this.screen.requestRender();
  }

  private appendMarkdown(label: string, text: string) {
    this.transcript.addChild(new Spacer(1));
    this.transcript.addChild(new Text(bold(label), 1, 0));
    const body = new Markdown(plain(text), 1, 0, markdownTheme);
    this.transcript.addChild(body);
    return body;
  }

  addPrompt(prompt: string) {
    this.transcript.addChild({ invalidate() {}, render: width => promptLines(prompt, width) });
    this.editor.addToHistory(prompt);
  }

  notice(message: string) {
    this.transcript.addChild(new Text(plain(message), 1, 0));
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
    this.suggestion = text;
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

  choose(title: string, items: SelectItem[], select: (item: SelectItem) => void, filter?: string) {
    this.choosing = true;
    this.refreshComposer();
    const panel = new Container();
    const list = new SelectList(items, 6, listTheme);
    const keys = ["up", "down", "pageUp", "pageDown", "enter", "escape"] as const;
    panel.addChild(new Text(title, 1, 0));
    let focus: SelectList | Input = list;
    if (filter !== undefined) {
      const search = new Input({ prompt: "Filter: " });
      search.setValue(filter);
      list.setFilter(filter);
      panel.addChild(search);
      focus = search;
      const readKey = search.handleInput.bind(search);
      search.handleInput = key => {
        if (keys.some(name => matchesKey(key, name))) list.handleInput(key);
        else {
          const previous = search.getValue();
          readKey(key);
          if (previous !== search.getValue()) list.setFilter(search.getValue());
        }
      };
    }
    panel.addChild(list);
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
    list.onCancel = () => this.focusEditor();
    list.onSelect = item => { this.focusEditor(); select(item); };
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
    this.status.addChild(new Text(dim("Ready · Enter sends · /help"), 1, 0));
    this.screen.requestRender();
  }

  private toolRow(name: string) {
    if (name === "skill" || this.transcript.children.at(-1) !== this.lastTool) {
      this.transcript.addChild(new Spacer(1));
    }
    const row = new Text("", 1, 0);
    this.transcript.addChild(row);
    this.lastTool = name === "skill" ? undefined : row;
    return row;
  }

  private groupReads(row: Text) {
    const children = this.transcript.children;
    if (this.reads && children[children.indexOf(row) - 1] === this.reads.row) {
      this.transcript.removeChild(row);
      if (this.lastTool === row) this.lastTool = this.reads.row;
      this.reads.row.setText(toolLine("read", "ok") + " × " + ++this.reads.count);
    } else this.reads = { row, count: 1 };
  }

  progress(event: Exclude<TurnProgress, { type: "usage" }>, cancelled: boolean) {
    switch (event.type) {
      case "text": {
        this.reply ??= { body: this.appendMarkdown("Rill", ""), text: "" };
        this.reply.text += event.delta;
        this.reply.body.setText(plain(this.reply.text));
        break;
      }
      case "reply_end":
        this.reply = undefined;
        break;
      case "tool": {
        const state = this.tools.get(event.id) ?? {
          row: this.toolRow(event.name), name: event.name, status: event.status, denied: event.denied, detail: event.detail,
        };
        state.status = event.status;
        state.denied = event.denied;
        state.detail = event.detail ?? state.detail;
        state.row.setText(toolLine(event.name, event.status, event.exitCode, event.denied, state.detail));
        if (event.name === "read" && event.status === "ok") this.groupReads(state.row);
        this.tools.set(event.id, state);
        break;
      }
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
    this.reply = undefined;
    for (const { row, name, status } of this.tools.values()) {
      if (status === "checking" || status === "running") row.setText(toolLine(name, "interrupted"));
    }
    this.tools.clear();
  }
}
