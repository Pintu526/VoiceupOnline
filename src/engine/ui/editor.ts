import type { ContractKey } from "../contracts.ts";
import type { PropertyEdit } from "./propertyModel.ts";

export interface History<T> {
  readonly past: readonly T[];
  readonly present: T;
  readonly future: readonly T[];
}

export function createHistory<T>(initial: T): History<T> {
  return { past: [], present: initial, future: [] };
}

export function recordChange<T>(history: History<T>, value: T): History<T> {
  if (Object.is(history.present, value)) return history;
  return { past: [...history.past, history.present].slice(-30), present: value, future: [] };
}

export function undoChange<T>(history: History<T>): History<T> {
  if (!history.past.length) return history;
  return { past: history.past.slice(0, -1), present: history.past[history.past.length - 1],
    future: [history.present, ...history.future] };
}

export function redoChange<T>(history: History<T>): History<T> {
  if (!history.future.length) return history;
  return { past: [...history.past, history.present], present: history.future[0], future: history.future.slice(1) };
}

/** Future contextual suggestions are data. This contract does not request or execute them. */
export interface AssistantContext {
  readonly blueprintKey: string;
  readonly component: ContractKey | null;
  readonly locale: string;
  readonly selectedViewport: "desktop" | "tablet" | "mobile";
}
export interface AssistantSuggestion {
  readonly message: string;
  readonly proposedEdit?: PropertyEdit;
}
