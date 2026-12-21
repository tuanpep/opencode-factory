export function toolStatusKey(status: string): string {
  return `tool_${status
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_")}`;
}
