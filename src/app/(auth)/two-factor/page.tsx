import Link from "next/link";
import { redirect } from "next/navigation";
import QRCode from "qrcode";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { getCtx } from "@/lib/auth";
import { APP_NAME } from "@/lib/brand";
import { beginSetup, businessesRequiring2fa, pendingSecret } from "@/lib/mfa";
import { newTotpSecret, otpauthUri } from "@/lib/totp";
import { AuthBanner } from "@/components/Brand";
import { EnableForm } from "@/components/TwoFactor";
import { signOut } from "../actions";
import { enableTwoFactor } from "./actions";

export const metadata = { title: "Set up two-factor sign-in" };

export default async function TwoFactorSetup() {
  const ctx = await getCtx();
  if (!ctx) redirect("/login");
  if (ctx.user.mfa) redirect("/account");
  const [u] = await db.select({ pending: schema.users.totpPending }).from(schema.users).where(eq(schema.users.id, ctx.user.id)).limit(1);
  let secret = u?.pending ? pendingSecret(u.pending) : null;
  if (!secret) { secret = newTotpSecret(); await beginSetup(ctx.user.id, secret); }
  const qr = await QRCode.toDataURL(otpauthUri(secret, ctx.user.email, APP_NAME), { errorCorrectionLevel: "M", margin: 1, width: 360 });
  const required = await businessesRequiring2fa(ctx.user.id);

  return (
    <div className="auth">
      <div className="card wide">
        <AuthBanner />
        <div className="body">
          <h1>Set up two-factor sign-in</h1>
          {required.length > 0 && (
            <div className="flash err" role="alert">{required.map((b) => b.name).join(", ")} {required.length > 1 ? "require" : "requires"} two-factor sign-in for everyone. Set it up to carry on.</div>
          )}
          <p className="muted small">After your password, FarmTrace will ask for a 6-digit code from an app on your phone. Someone who learns your password still can&apos;t get in.</p>
          <ol className="setup-steps">
            <li>Install an authenticator app, such as Google Authenticator, Microsoft Authenticator or 1Password.</li>
            <li>In the app, add an account and scan this code.
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img className="qr" src={qr} alt="QR code to add FarmTrace to your authenticator app" width={180} height={180} />
              <span className="hint">Can&apos;t scan? Enter this key instead: <code className="key">{secret.match(/.{1,4}/g)!.join(" ")}</code></span>
            </li>
            <li>Enter the code the app shows.</li>
          </ol>
          <EnableForm action={enableTwoFactor} />
          <div className="row" style={{ justifyContent: "space-between" }}>
            {required.length ? <form action={signOut}><button className="ghost" type="submit">Sign out</button></form> : <Link href="/account" className="small">Not now</Link>}
          </div>
        </div>
      </div>
    </div>
  );
}
