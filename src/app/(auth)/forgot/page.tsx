import Link from "next/link";
import { KeyRound } from "lucide-react";
import { Flash } from "@/components/Flash";
import { AuthBanner } from "@/components/Brand";
import { requestReset } from "../actions";

export const metadata = { title: "Forgot password" };

export default async function Forgot({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  return (
    <div className="auth">
      <form className="card" action={requestReset}>
        <AuthBanner />
        <div className="body">
          <h1>Forgot your password?</h1>
          <Flash ok={sp.ok} err={sp.err} />
          {!sp.ok && <>
            <p className="small muted">Enter the email you sign in with. We&apos;ll send a link to choose a new password.</p>
            <label className="f" htmlFor="email">Email<input id="email" name="email" type="email" autoComplete="email" required maxLength={254} /></label>
            <button className="primary" type="submit"><KeyRound />Send reset link</button>
          </>}
          <p className="small muted"><Link href="/login">Back to sign in</Link></p>
        </div>
      </form>
      <p className="foot"><Link href="/privacy">Privacy</Link> · <Link href="/terms">Terms</Link> · Encrypted connection</p>
    </div>
  );
}
