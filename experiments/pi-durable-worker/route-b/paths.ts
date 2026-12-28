import { homedir } from "node:os";
import { join } from "node:path";

export function stateDirectory(): string {
  return join(homedir(), ".rill", "pi-durable-experiment");
}

export function databasePath(): string {
  return join(stateDirectory(), "scheduler.sqlite");
}

export function socketPath(): string {
  return join(stateDirectory(), "scheduler.sock");
}

export function lockDirectory(): string {
  return join(stateDirectory(), "scheduler.lock");
}

export function logDirectory(): string {
  return join(stateDirectory(), "logs");
}

export function hostLogPath(): string {
  return join(stateDirectory(), "host.log");
}
