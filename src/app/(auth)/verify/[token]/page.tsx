import Link from "next/link";
import { MailCheck } from "lucide-react";
import { AuthBanner } from "@/components/Brand";
import { peekToken } from "@/lib/email-tokens";
import { confirmEmail } from "../../actions";

export const metadata = { title: "Confirm your email", referrer: "no-referrer" };

/** A button, not an automatic check on opening: email scanners open links, and a person should be the one confirming. */
export default async function Verify({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const t = await peekToken(token, "verify");
  return (
    <div className="auth">
      <form className="card" action={confirmEmail}>
        <AuthBanner />
        <div className="body">
          <h1>Confirm your email</h1>
          {!t ? <>
            <p className="small">This link has expired or was already used. Sign in and send a new one from Privacy and security.</p>
            <Link className="btn primary" href="/login">Sign in</Link>
          </> : <>
            <p className="small">Confirm that <b>{t.email}</b> is your email address.</p>
            <input type="hidden" name="token" value={token} />
            <button className="primary" type="submit"><MailCheck />Confirm email address</button>
          </>}
        </div>
      </form>
    </div>
  );
}
