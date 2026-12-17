"use client";
import { useActionState } from "react";
import Link from "next/link";
import { Download, KeyRound, ShieldCheck } from "lucide-react";
import type { CodesState } from "@/app/(auth)/two-factor/actions";

/** Recovery codes, shown once, with a plain-text download. */
export function RecoveryCodes({ codes, next }: { codes: string[]; next?: { href: string; label: string } }) {
  const file = `FarmTrace recovery codes\nEach code works once. Keep them somewhere safe and private.\n\n${codes.join("\n")}\n`;
  return (
    <div className="codes-box" role="status">
      <p className="small"><b>Save these recovery codes now.</b> You will not see them again. Each one lets you sign in once if you lose your phone.</p>
      <ol className="codes">{codes.map((c) => <li key={c}><code>{c}</code></li>)}</ol>
      <div className="row" style={{ justifyContent: "space-between", flexWrap: "wrap", gap: 10 }}>
        <a className="btn" href={`data:text/plain;charset=utf-8,${encodeURIComponent(file)}`} download="farmtrace-recovery-codes.txt"><Download size={16} />Download as text</a>
        {next && <Link className="btn primary" href={next.href}>{next.label}</Link>}
      </div>
    </div>
  );
}

export function EnableForm({ action }: { action: (s: CodesState, fd: FormData) => Promise<CodesState> }) {
  const [state, run, pending] = useActionState(action, null);
  if (state?.codes) return <RecoveryCodes codes={state.codes} next={{ href: "/account?ok=" + encodeURIComponent("Two-factor sign-in is on."), label: "I have saved them" }} />;
  return (
    <form action={run} style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      {state?.error && <div className="flash err" role="alert">{state.error}</div>}
      <label className="f" htmlFor="code">6-digit code from the app
        <input id="code" name="code" className="otp" inputMode="numeric" pattern="[0-9 ]{6,7}" autoComplete="one-time-code" required maxLength={7} placeholder="123456" />
      </label>
      <button className="primary" type="submit" disabled={pending}><ShieldCheck />{pending ? "Checking…" : "Turn on two-factor sign-in"}</button>
    </form>
  );
}

export function RegenerateForm({ action }: { action: (s: CodesState, fd: FormData) => Promise<CodesState> }) {
  const [state, run, pending] = useActionState(action, null);
  if (state?.codes) return <RecoveryCodes codes={state.codes} />;
  return (
    <form action={run} className="row" style={{ alignItems: "end", gap: 10, flexWrap: "wrap" }}>
      <label className="f" htmlFor="regen-code" style={{ flex: "1 1 180px" }}>Current code from your app
        <input id="regen-code" name="code" inputMode="numeric" autoComplete="one-time-code" required maxLength={20} placeholder="123456" />
      </label>
      <button type="submit" disabled={pending}><KeyRound size={16} />{pending ? "Working…" : "Make new recovery codes"}</button>
      {state?.error && <div className="flash err" role="alert" style={{ flexBasis: "100%" }}>{state.error}</div>}
    </form>
  );
}
