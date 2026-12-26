import { NextResponse } from "next/server";
import { cronAuthorized } from "@/lib/cron";
import { runReminders } from "@/lib/reminders";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** Daily payment reminders. Vercel Cron calls this with `Authorization: Bearer $CRON_SECRET` (see vercel.json). */
export async function GET(req: Request) {
  if (!cronAuthorized(req)) return new NextResponse("Unauthorized", { status: 401 });
  return NextResponse.json({ ok: true, ...(await runReminders()) });
}
