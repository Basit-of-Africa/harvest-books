import Link from "next/link";
import { KeyRound } from "lucide-react";
import { Flash } from "@/components/Flash";
import { AuthBanner } from "@/components/Brand";
import { peekToken } from "@/lib/email-tokens";
import { resetPassword } from "../../actions";

export const metadata = { title: "Choose a new password", referrer: "no-referrer" };

export default async function Reset({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<Record<string, string>> }) {
  const { token } = await params;
  const sp = await searchParams;
  const t = await peekToken(token, "reset");
  return (
    <div className="auth">
      <form className="card" action={resetPassword}>
        <AuthBanner />
        <div className="body">
          <h1>Choose a new password</h1>
          <Flash ok={sp.ok} err={sp.err} />
          {!t ? <>
            <p className="small">This link has expired or was already used. Reset links work once, for 30 minutes.</p>
            <Link className="btn primary" href="/forgot">Send a new link</Link>
          </> : <>
            <p className="small muted">For {t.email}. Every device signed in to this account will be signed out.</p>
            <input type="hidden" name="token" value={token} />
            <input type="email" name="username" autoComplete="username" defaultValue={t.email} hidden readOnly />
            <label className="f" htmlFor="password">New password<input id="password" name="password" type="password" autoComplete="new-password" required minLength={12} maxLength={200} /><span className="hint">At least 12 characters. A short sentence works well.</span></label>
            <label className="f" htmlFor="confirm">Type it again<input id="confirm" name="confirm" type="password" autoComplete="new-password" required minLength={12} maxLength={200} /></label>
            <button className="primary" type="submit"><KeyRound />Save new password</button>
          </>}
        </div>
      </form>
    </div>
  );
}
