import { proxyApprover } from "@/lib/factory/approver-proxy";
import { loadFactory } from "@/lib/factory/server";
import { proxyGet } from "@/lib/factory/proxy";

type Context = { params: Promise<{ path: string[] }> };

export async function GET(request: Request, context: Context) {
  const { path } = await context.params;
  return proxyGet(request, path, { load: loadFactory });
}

export async function POST(request: Request, context: Context) {
  const { path } = await context.params;
  return proxyApprover(request, path, { load: loadFactory });
}

export async function DELETE(request: Request, context: Context) {
  const { path } = await context.params;
  return proxyApprover(request, path, { load: loadFactory });
}
