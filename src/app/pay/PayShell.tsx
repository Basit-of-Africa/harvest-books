import Link from "next/link";
import { Lock } from "lucide-react";
import type { schema } from "@/db";

/** The customer-facing frame: the business's own name and logo, with FarmTrace only in the footer. */
export function PayShell({ b, children }: { b: typeof schema.businesses.$inferSelect; children: React.ReactNode }) {
  return (
    <div className="auth pay">
      <div className="card">
        <div className="banner pay-banner" style={{ ["--brand" as string]: b.brandColor }}>
          <span className="tls"><Lock aria-hidden="true" />Secure</span>
          {b.logo ? <img className="pay-logo" src={b.logo} alt="" /> : null}
          <b>{b.name}</b>
          <small>Invoice payment</small>
        </div>
        <div className="body">{children}</div>
      </div>
      <p className="foot">Payments handled by the business&apos;s payment provider · <Link href="/privacy">Privacy</Link></p>
    </div>
  );
}
