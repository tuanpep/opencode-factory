import type { RunHealth } from "opencode-factory/api";

/** Live state for a run: stuck or blocked wins, otherwise the activity, otherwise running. */
export function activityStatus(run: RunHealth): string {
  if (run.stuck) {
    return run.activity?.state === "blocked" ? "blocked" : "stuck";
  }
  const state = run.activity?.state;
  if (!state || state === "working") return "running";
  return state;
}

export function toolStatusKey(status: string): string {
  return `tool_${status
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_")}`;
}
