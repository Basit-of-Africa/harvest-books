import { redirect } from "next/navigation";
import { ShieldCheck } from "lucide-react";
import { Flash } from "@/components/Flash";
import { AuthBanner } from "@/components/Brand";
import { currentChallenge } from "@/lib/mfa";
import { cancelSignIn, verifySignIn } from "../../actions";

export const metadata = { title: "Two-factor sign-in" };

export default async function Verify({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const ch = await currentChallenge();
  if (!ch) redirect("/login?err=" + encodeURIComponent("That sign-in has expired. Enter your password again."));
  const sp = await searchParams;
  return (
    <div className="auth">
      <div className="card">
        <AuthBanner />
        <div className="body">
          <h1>Enter your code</h1>
          <p className="muted small">Open your authenticator app and enter the 6-digit code for FarmTrace ({ch.u.email}). Lost your phone? Enter one of your recovery codes instead.</p>
          <Flash ok={sp.ok} err={sp.err} />
          <form action={verifySignIn} style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            <label className="f" htmlFor="code">Code
              <input id="code" name="code" className="otp" inputMode="text" autoComplete="one-time-code" autoCapitalize="characters" spellCheck={false} required maxLength={20} autoFocus placeholder="123456" />
            </label>
            <button className="primary" type="submit"><ShieldCheck />Verify and sign in</button>
          </form>
          <form action={cancelSignIn}><button className="ghost" type="submit">Use a different account</button></form>
        </div>
      </div>
      <p className="foot">The code changes every 30 seconds</p>
    </div>
  );
}
