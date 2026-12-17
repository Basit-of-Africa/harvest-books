import Link from "next/link";
import { CalendarClock, ChevronRight, FileBarChart, Landmark, Wallet } from "lucide-react";
import { requireBusiness } from "@/lib/auth";
import { REPORTS, type ReportId } from "@/lib/reports";

export const metadata = { title: "Reports" };

const ICON: Record<ReportId, React.ReactNode> = {
  "profit-and-loss": <FileBarChart />, "balance-sheet": <Landmark />, "aged-receivables": <CalendarClock />, "aged-payables": <Wallet />,
};

export default async function Reports() {
  await requireBusiness();
  return (
    <div className="wrap">
      <div className="head"><div className="titles"><h1>Reports</h1>
        <p className="lede">Financial statements built from the double-entry ledger that every book posts to. Print them, save them as PDF or download them as CSV for your accountant, lender or grant body.</p></div></div>
      <div className="report-cards">
        {(Object.keys(REPORTS) as ReportId[]).map((id) => (
          <Link key={id} href={`/reports/${id}`} className="report-card">
            <span className="ico" aria-hidden="true">{ICON[id]}</span>
            <span><b>{REPORTS[id].title}</b><small>{REPORTS[id].blurb}</small></span>
            <ChevronRight className="go" aria-hidden="true" />
          </Link>
        ))}
      </div>
      <p className="hint">The trial balance and the latest journal entries are on the <Link href="/accounts">Trial balance</Link> page.</p>
    </div>
  );
}
