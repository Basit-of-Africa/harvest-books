import { NextResponse } from "next/server";
import { webhook } from "@/lib/payments/service";

export const dynamic = "force-dynamic";
const MAX_BODY = 64 * 1024;

/** Provider webhooks: POST /api/payments/paystack and /api/payments/flutterwave. */
export async function POST(req: Request, { params }: { params: Promise<{ provider: string }> }) {
  const { provider } = await params;
  if (provider !== "paystack" && provider !== "flutterwave") return new NextResponse("Not found", { status: 404 });
  if (Number(req.headers.get("content-length") ?? 0) > MAX_BODY) return new NextResponse("Too large", { status: 413 });
  const raw = await req.text(); // the signature covers the exact bytes, so read the body as text
  if (raw.length > MAX_BODY) return new NextResponse("Too large", { status: 413 });
  try {
    const status = await webhook(provider, raw, req.headers);
    return new NextResponse(status === 200 ? "ok" : "", { status });
  } catch (e) {
    console.error("payment webhook failed", provider, (e as Error).message);
    return new NextResponse("", { status: 500 }); // the provider will retry
  }
}
