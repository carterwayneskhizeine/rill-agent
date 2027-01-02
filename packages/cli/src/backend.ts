import type { CompactionReport } from "../../agent/src/context.ts";
import type { TurnEvent, TurnReport } from "../../agent/src/execute.ts";
import type { SessionLocation, SessionView } from "../../agent/src/session.ts";
import type { TurnProgress } from "../../agent/src/turn.ts";
import type { LaunchSettings, TurnOptions } from "../../agent/src/conversation.ts";
import type { TokenUsage } from "../../ai/src/model.ts";
import type { PermissionApprover, PermissionMode } from "../../tools/src/permissions.ts";

export interface SessionSummary {
  id: string;
  name?: string;
  modified: string;
  messageCount: number;
  parent?: { conversationId: string | number; at?: number | string };
}

export interface TranscriptRow {
  at: string | number;
  role: string;
  time: number;
  tool?: string;
  text: string;
  boundary?: boolean;
}

export interface TurnInput extends Omit<TurnOptions, "settings" | "id" | "fresh"> {
  id?: string;
  fresh?: boolean;
  useSavedModel?: boolean;
  waitForLock?: boolean;
}

export interface CompactRequest {
  cwd?: string;
  workspace?: string;
  prompt?: string;
  model?: string;
  expectedProvider?: string | null;
  windowLimit?: number;
  settings?: LaunchSettings;
}

export interface PermissionTransport {
  getMode?: () => PermissionMode;
  approve?: PermissionApprover;
  onOpen?: (send: (frame: unknown) => void) => void;
}

export interface ChatBackend {
  kind: "local" | "daemon";
  main(location: SessionLocation, signal?: AbortSignal): Promise<SessionView | undefined>;
  list(location: SessionLocation, signal?: AbortSignal): Promise<SessionSummary[]>;
  read(id: string, location: SessionLocation, signal?: AbortSignal): Promise<SessionView>;
  rename(id: string | undefined, location: SessionLocation, name: string, signal?: AbortSignal): Promise<SessionView>;
  transcript(id: string, location: SessionLocation, signal?: AbortSignal): Promise<TranscriptRow[]>;
  branch(id: string, location: SessionLocation, at?: string | number, signal?: AbortSignal): Promise<SessionView>;
  compact(id: string, location: SessionLocation, request: CompactRequest, signal: AbortSignal):
    Promise<{ session: SessionView; usage?: CompactionReport }>;
  run(options: TurnInput, signal: AbortSignal, emit: (event: TurnEvent) => void, saved?: boolean,
    permission?: PermissionTransport): Promise<void>;
  newChat?(location: SessionLocation): Promise<void>;
}
