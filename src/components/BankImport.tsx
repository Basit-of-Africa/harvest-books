"use client";
import { useMemo, useState } from "react";
import { FileUp, Upload } from "lucide-react";
import { MAX_CSV_BYTES, mappingProblem, parseStatement, type Mapping } from "@/lib/bank-csv";
import { SubmitButton } from "./SubmitButton";

const FIELDS: { key: keyof Omit<Mapping, "headerRow">; label: string; hint?: string }[] = [
  { key: "date", label: "Date" },
  { key: "description", label: "Description" },
  { key: "reference", label: "Reference" },
  { key: "debit", label: "Money out (debit)" },
  { key: "credit", label: "Money in (credit)" },
  { key: "amount", label: "Amount (one column)", hint: "Only when there are no separate debit and credit columns" },
  { key: "drcr", label: "DR/CR column" },
  { key: "balance", label: "Balance" },
];

const naira = (n: number) => (n < 0 ? "−" : "") + "₦" + Math.abs(n).toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * Reads the CSV in the browser to show what will be imported and let people fix the columns.
 * The server parses the same text again with the chosen columns; nothing here is trusted.
 */
export function BankImport({ action }: { action: (fd: FormData) => Promise<void> }) {
  const [file, setFile] = useState<{ name: string; text: string } | null>(null);
  const [error, setError] = useState("");
  const [mapping, setMapping] = useState<Mapping | null>(null);

  const parsed = useMemo(() => (file ? parseStatement(file.text, mapping ?? undefined) : null), [file, mapping]);
  const m = parsed?.mapping;
  const problem = m ? mappingProblem(m) : null;
  const totals = parsed ? parsed.lines.reduce((t, l) => (l.amount > 0 ? { ...t, in: t.in + l.amount } : { ...t, out: t.out - l.amount }), { in: 0, out: 0 }) : null;

  async function pick(f: File | undefined) {
    setError(""); setFile(null); setMapping(null);
    if (!f) return;
    if (f.size > MAX_CSV_BYTES) { setError("That file is too large. Export a shorter period, such as one quarter."); return; }
    if (/\.(xlsx?|pdf)$/i.test(f.name)) { setError("Save the statement as CSV first (in Excel: File, Save As, CSV). PDF statements can't be read."); return; }
    setFile({ name: f.name, text: await f.text() });
  }
  const set = (k: keyof Mapping, v: number) => m && setMapping({ ...m, [k]: v });

  return (
    <div className="bank-import">
      <label className="drop">
        <FileUp aria-hidden="true" />
        <span><b>{file ? file.name : "Choose a bank statement (CSV)"}</b><small>Export it from your bank&apos;s internet banking as CSV. GTBank, Access, Zenith, First Bank, UBA, Moniepoint and most others work.</small></span>
        <input type="file" accept=".csv,text/csv" onChange={(e) => pick(e.target.files?.[0])} />
      </label>
      {error && <div className="flash err" role="alert">{error}</div>}

      {parsed && m && (
        <>
          <details className="mapping" open={!!problem}>
            <summary>Columns {problem ? <span className="chip bad">Check</span> : <span className="chip ok dot">Detected</span>}</summary>
            <div className="grid g4">
              <label className="f">Header row
                <select value={m.headerRow} onChange={(e) => set("headerRow", +e.target.value)}>
                  {parsed.rows.slice(0, 30).map((r, i) => <option key={i} value={i}>Row {i + 1}: {r.slice(0, 3).join(", ").slice(0, 40)}</option>)}
                </select>
              </label>
              {FIELDS.map((f) => (
                <label key={f.key} className="f" title={f.hint}>{f.label}
                  <select value={m[f.key]} onChange={(e) => set(f.key, +e.target.value)}>
                    <option value={-1}>Not in this file</option>
                    {parsed.header.map((h, i) => <option key={i} value={i}>{h || `Column ${i + 1}`}</option>)}
                  </select>
                </label>
              ))}
            </div>
          </details>
          {problem ? <div className="flash err" role="alert">{problem}</div> : (
            <>
              <p className="small">
                <b>{parsed.lines.length}</b> transaction{parsed.lines.length === 1 ? "" : "s"}
                {parsed.lines.length > 0 && <> from {parsed.lines.map((l) => l.date).sort()[0]} to {parsed.lines.map((l) => l.date).sort().at(-1)}: {naira(totals!.in)} in, {naira(totals!.out)} out.</>}
                {parsed.errors.length > 0 && <span className="muted"> {parsed.errors.length} row{parsed.errors.length === 1 ? "" : "s"} could not be read and will be left out.</span>}
              </p>
              {parsed.lines.length > 0 && (
                <div className="tbl"><table>
                  <thead><tr><th>Date</th><th>Description</th><th>Reference</th><th className="r">Amount</th><th className="r">Balance</th></tr></thead>
                  <tbody>{parsed.lines.slice(0, 6).map((l) => (
                    <tr key={l.seq}><td className="d">{l.date}</td><td>{l.description}</td><td>{l.reference}</td>
                      <td className={`r${l.amount < 0 ? " neg" : ""}`}>{naira(l.amount)}</td><td className="r">{l.balance === null ? "" : naira(l.balance)}</td></tr>))}
                  </tbody>
                </table></div>
              )}
              {parsed.lines.length > 0 && (
                <form action={action} className="row end">
                  <input type="hidden" name="csv" value={file!.text} />
                  <input type="hidden" name="filename" value={file!.name} />
                  <input type="hidden" name="mapping" value={JSON.stringify(m)} />
                  <SubmitButton pendingLabel="Importing…"><Upload />Import {parsed.lines.length} line{parsed.lines.length === 1 ? "" : "s"}</SubmitButton>
                </form>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}
