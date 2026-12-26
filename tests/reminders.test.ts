import { test } from "node:test";
import assert from "node:assert/strict";
import { addDaysISO, nextStep, reminderEmail, stepToSend, type History } from "../src/lib/reminder-math";

const days = [-3, 0, 7, 30];
const due = "2026-03-14";

test("nothing before the first step", () => {
  assert.equal(stepToSend(due, "2026-03-10", days, []), null);
  assert.equal(stepToSend(due, "2026-03-11", days, []), -3);
});

test("only the latest step that has come due, never a backlog", () => {
  assert.equal(stepToSend(due, "2026-05-01", days, []), 30, "48 days late: just the 30-day reminder");
  assert.equal(stepToSend(due, "2026-03-22", days, [{ day: -3, status: "sent", sentOn: "2026-03-11" }]), 7, "skips the missed due-date step");
});

test("each step once, and a gap between emails", () => {
  const h: History = [{ day: 0, status: "sent", sentOn: "2026-03-14" }];
  assert.equal(stepToSend(due, "2026-03-15", days, h), null, "already sent");
  assert.equal(stepToSend(due, "2026-03-15", days, [{ day: 0, status: "sending", sentOn: "2026-03-15" }]), null, "another run is sending it");
  // steps 0 and 7 both due after a pause; the day-0 one went out yesterday, so wait
  assert.equal(stepToSend(due, "2026-03-21", days, [{ day: 0, status: "sent", sentOn: "2026-03-20" }]), null);
  assert.equal(stepToSend(due, "2026-03-22", days, [{ day: 0, status: "sent", sentOn: "2026-03-20" }]), 7);
  // a manual reminder also counts toward the gap
  assert.equal(stepToSend(due, "2026-03-14", days, [{ day: null, status: "sent", sentOn: "2026-03-13" }]), null);
});

test("failed sends are retried, up to three times", () => {
  const f = (n: number): History => Array.from({ length: n }, () => ({ day: 7, status: "failed", sentOn: "2026-03-21" }));
  assert.equal(stepToSend(due, "2026-03-22", days, f(2)), 7);
  assert.equal(stepToSend(due, "2026-03-22", days, f(3)), null);
});

test("next step for display", () => {
  assert.deepEqual(nextStep(due, "2026-03-01", days, []), { day: -3, on: "2026-03-11" });
  assert.deepEqual(nextStep(due, "2026-03-14", days, [{ day: 0, status: "sent", sentOn: "2026-03-14" }]), { day: 7, on: "2026-03-21" });
  assert.equal(nextStep(due, "2026-06-01", days, [{ day: 30, status: "sent", sentOn: "2026-04-13" }]), null);
  assert.equal(addDaysISO("2026-02-27", 3), "2026-03-02");
});

test("email wording follows how late it is", () => {
  const base = { business: { name: "Demo Agro Farms", bankDetails: "Example Bank\n0000000000", email: "farm@example.com", phone: "+2348012345678" },
    invoice: { number: "INV0001", kindLabel: "Invoice", customerName: "Ibadan Feed Mills", dueDate: due, total: 744000, amountPaid: 244000, irn: "INV0001-AB12CD34-20260212" }, due: 500000 };
  const before = reminderEmail({ ...base, today: "2026-03-11", payLink: "https://app.example/pay/tok" });
  assert.equal(before.subject, "Reminder: Invoice INV0001 is due on 14 Mar 2026");
  assert.match(before.text, /Amount due: NGN 500,000\.00/);
  assert.match(before.text, /already paid/);
  assert.match(before.text, /Pay online by card, bank transfer or USSD:\nhttps:\/\/app\.example\/pay\/tok/);
  assert.match(before.text, /Or pay by bank transfer to:\nExample Bank/);
  assert.equal(reminderEmail({ ...base, today: due }).subject, "Invoice INV0001 is due today");
  assert.equal(reminderEmail({ ...base, today: "2026-03-15" }).subject, "Invoice INV0001 is 1 day overdue");
  const late = reminderEmail({ ...base, today: "2026-04-13" });
  assert.equal(late.subject, "Overdue: Invoice INV0001, 30 days past due");
  assert.match(late.text, /Please pay it now/);
  assert.doesNotMatch(late.text, /Pay online/, "no link line when there's no link");
  assert.doesNotMatch(late.text, /\n\n\n/, "no stacked blank lines");
});
