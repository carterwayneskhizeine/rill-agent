import {
  CombinedAutocompleteProvider, Container, Editor, Input, Loader, Markdown, SelectList, Text,
  matchesKey, stripTerminalSequences, type EditorTheme, type MarkdownTheme, type SelectItem, type TUI,
} from "@earendil-works/pi-tui";
import type { SessionView } from "../../agent/src/session.ts";
import { toolOutcome, type ToolStatus, type TurnProgress } from "../../agent/src/turn.ts";
import type { TokenUsage } from "../../ai/src/model.ts";

export const commands = [
  { name: "new", description: "Start a new conversation" },
  { name: "resume", description: "Open a saved conversation" },
  { name: "model", description: "Choose a model from the catalog" },
  { name: "help", description: "Show commands and keys" },
  { name: "exit", description: "Leave chat" },
];

const plain = (text: string) => stripTerminalSequences(text).replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, "");
const identity = (text: string) => text;
const bold = (text: string) => `\x1b[1m${text}\x1b[22m`;
const dim = (text: string) => `\x1b[2m${text}\x1b[22m`;
const accent = (text: string) => `\x1b[36m${text}\x1b[39m`;
const listTheme = {
  selectedPrefix: accent, selectedText: bold, description: dim, scrollInfo: dim, noMatch: dim,
};
const editorTheme: EditorTheme = { borderColor: dim, selectList: listTheme };
const markdownTheme: MarkdownTheme = {
  heading: bold, link: accent, linkUrl: dim, code: accent, codeBlock: identity, codeBlockBorder: dim,
  quote: dim, quoteBorder: dim, hr: dim, listBullet: accent, bold,
  italic: text => `\x1b[3m${text}\x1b[23m`, strikethrough: text => `\x1b[9m${text}\x1b[29m`,
  underline: text => `\x1b[4m${text}\x1b[24m`, resolveLink: () => undefined,
};

const toolLabels = { checking: "Checking", running: "Running", ok: "Succeeded", error: "Failed", blocked: "Denied" };

function toolLine(name: string, status: ToolStatus | "interrupted", exitCode?: number) {
  const label = status === "interrupted" ? "Interrupted" : toolLabels[status];
  return `Tool ${plain(name).replace(/\s+/g, " ").slice(0, 64)} · ${label}` +
    (Number.isInteger(exitCode) ? ` (exit ${exitCode})` : "");
}

function messageText(content: string | readonly { type: string; text?: string }[]) {
  if (typeof content === "string") return content;
  return content.flatMap(part => part.type === "text" ? [part.text] : []).join("");
}

export class ChatView {
  private transcript = new Container();
  private input = new Container();
  private status = new Container();
  private footer = new Text("", 1, 0);
  private reply?: { body: Markdown; text: string };
  private tools = new Map<string, { row: Text; name: string; status: ToolStatus }>();
  private loader?: Loader;
  private editor!: Editor;
  private submitting = true;
  private autocomplete: CombinedAutocompleteProvider;
  private screen: TUI;
  private workspace: string;
  private enabled: string[];
  private submit: (text: string) => void;

  constructor(screen: TUI, workspace: string, enabled: string[], submit: (text: string) => void) {
    this.screen = screen;
    this.workspace = workspace;
    this.enabled = enabled;
    this.submit = submit;
    this.autocomplete = new CombinedAutocompleteProvider(commands, workspace);
    for (const component of [this.transcript, this.status, this.input, this.footer]) screen.addChild(component);
  }

  showSession(session?: SessionView) {
    this.transcript.clear();
    this.reply = undefined;
    this.tools.clear();
    this.editor = new Editor(this.screen, editorTheme, { paddingX: 1 });
    this.editor.onSubmit = this.submit;
    this.editor.disableSubmit = !this.submitting;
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
        this.notice(toolLine(message.toolName, toolOutcome(message.isError, message.durationMs)));
      } else {
        const text = messageText(message.content);
        if (message.role === "user") this.addPrompt(text);
        if (message.role === "assistant" && text) this.appendMarkdown("Rill", text);
      }
    }
    this.screen.requestRender();
  }

  private appendMarkdown(label: string, text: string) {
    this.transcript.addChild(new Text(bold(label), 1, 0));
    const body = new Markdown(plain(text), 1, 0, markdownTheme);
    this.transcript.addChild(body);
    return body;
  }

  addPrompt(prompt: string) {
    this.transcript.addChild(new Text(bold("You") + "\n" + plain(prompt), 1, 0));
    this.editor.addToHistory(prompt);
  }

  notice(message: string) {
    this.transcript.addChild(new Text(plain(message), 1, 0));
    this.screen.requestRender();
  }

  setSubmitting(enabled: boolean) {
    this.submitting = enabled;
    this.editor.disableSubmit = !enabled;
  }

  restoreDraft(prompt: string) {
    if (!this.editor.getText()) this.editor.setText(prompt);
  }

  private focusEditor() {
    this.input.clear();
    this.input.addChild(this.editor);
    this.screen.setFocus(this.editor);
    this.screen.requestRender();
  }

  choose(title: string, items: SelectItem[], select: (item: SelectItem) => void, filter?: string) {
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
    list.onCancel = () => this.focusEditor();
    list.onSelect = item => { this.focusEditor(); select(item); };
    this.input.clear();
    this.input.addChild(panel);
    this.screen.setFocus(focus);
    this.screen.requestRender();
  }

  setFooter(model: string, session?: string, usage?: TokenUsage) {
    const tokens = usage ? `${usage.total} (in ${usage.input}, out ${usage.output})` : "—";
    this.footer.setText(plain(`Model: ${model}  │  Session: ${session ?? "new"}\nWorkspace: ${this.workspace}\n` +
      `Tools: ${this.enabled.join(", ")}  │  Turn tokens: ${tokens}`));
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
    this.status.addChild(new Text("Ready · Enter sends · Ctrl+J adds a line · /help", 1, 0));
    this.screen.requestRender();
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
        const state = this.tools.get(event.id) ?? { row: new Text("", 1, 0), name: event.name, status: event.status };
        if (!this.tools.has(event.id)) this.transcript.addChild(state.row);
        state.status = event.status;
        state.row.setText(toolLine(event.name, event.status, event.exitCode));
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
