"use server";
import { redirect } from "next/navigation";
import { simulate, startCheckout } from "@/lib/payments/service";

const str = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();

export async function payNow(fd: FormData) {
  const token = str(fd, "token");
  const res = await startCheckout(token, str(fd, "email"));
  if ("error" in res) redirect(`/pay/${encodeURIComponent(token)}?err=${encodeURIComponent(res.error)}`);
  redirect(res.url);
}

export async function testOutcome(fd: FormData) {
  const token = str(fd, "token"), ref = str(fd, "ref");
  await simulate(token, ref, str(fd, "outcome") === "paid" ? "paid" : "failed");
  redirect(`/pay/${encodeURIComponent(token)}/done?ref=${encodeURIComponent(ref)}`);
}
