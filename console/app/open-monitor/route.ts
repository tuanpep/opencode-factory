import { NextResponse } from "next/server";

import { loadFactory } from "@/lib/factory/server";

/** Server-only redirect into `factory serve` with the token (never exposed to the client bundle). */
export function GET() {
  const { url, token } = loadFactory();
  if (!token.ok) {
    return NextResponse.json({ error: token.reason }, { status: 503 });
  }
  const target = new URL("/", url);
  target.searchParams.set("token", token.token);
  return NextResponse.redirect(target);
}
