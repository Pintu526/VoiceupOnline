import { toEngineError } from "../../platform/commands.ts";
import type { EngineSupabase } from "../../platform/client.ts";
import type { EventKey, RunStatus, Workflow } from "../../workflow/kernel.ts";

export interface WorkflowRow { workflowId: string; key: string; name: string; latestVersion: number; liveVersion: number | null; revision: number; updatedAt: string; definition: Workflow; versions: { version: number; at: string }[]; runs: Partial<Record<RunStatus, number>> }
export interface RunRow { runId: string; workflowId: string; name: string; version: number; event: EventKey; status: RunStatus; step: string; wakeAt: string | null; createdAt: string; revision: number; history: { at: string; step: string; what: string; detail: string | null }[] }
export interface MyWork { questions: { runId: string; step: string; question: string; dueAt: string; orderId: string | null }[]; tasks: { taskId: string; title: string; createdAt: string; orderId: string | null }[] }

export function createAutomationClient(supabase: Pick<EngineSupabase, "rpc">, inst: string) {
  async function rpc<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
    const { data, error } = await supabase.rpc(`voiceup_engine_market_${name}`, args);
    if (error) throw toEngineError(error);
    return data as T;
  }
  const at = { p_installation_id: inst };
  return {
    list: () => rpc<WorkflowRow[]>("workflows", at),
    version: (id: string, version: number) => rpc<Workflow>("workflow_version", { p_workflow_id: id, p_version: version }),
    save: (definition: Workflow, revision: number | null) => rpc<{ workflowId: string; version: number; revision: number }>("save_workflow", { ...at, p_definition: definition, p_expected_revision: revision }),
    set: (w: Pick<WorkflowRow, "workflowId" | "revision">, version: number | null) => rpc("set_workflow", { p_workflow_id: w.workflowId, p_version: version, p_expected_revision: w.revision }),
    runs: (id: string | null) => rpc<RunRow[]>("workflow_runs", { ...at, p_workflow_id: id, p_before: null }),
    control: (r: Pick<RunRow, "runId" | "revision">, action: "pause" | "resume" | "cancel" | "retry") => rpc("control_run", { p_run_id: r.runId, p_action: action, p_expected_revision: r.revision }),
    mine: () => rpc<MyWork>("tasks", at),
    answer: (runId: string, step: string, yes: boolean) => rpc("answer_workflow", { p_run_id: runId, p_step: step, p_yes: yes }),
    finish: (taskId: string) => rpc("finish_task", { p_task_id: taskId })
  };
}
