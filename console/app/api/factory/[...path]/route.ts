import { loadFactory } from "@/lib/factory/server";
import { proxyGet } from "@/lib/factory/proxy";

export async function GET(
  request: Request,
  context: { params: Promise<{ path: string[] }> },
) {
  const { path } = await context.params;
  return proxyGet(request, path, { load: loadFactory });
}
