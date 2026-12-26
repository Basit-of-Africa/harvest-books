import { NextResponse } from "next/server";
import { cronAuthorized } from "@/lib/cron";
import { purgeExpired } from "@/lib/privacy";

/** Daily retention clean-up. Vercel Cron calls this with `Authorization: Bearer $CRON_SECRET` (see vercel.json). */
export async function GET(req: Request) {
  if (!cronAuthorized(req)) return new NextResponse("Unauthorized", { status: 401 });
  const removed = await purgeExpired();
  return NextResponse.json({ ok: true, removed });
}
