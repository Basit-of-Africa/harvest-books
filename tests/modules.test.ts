import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_MODULES, enabledModules, hasModule, moduleForPath } from "../src/lib/modules";

test("basic modules are on by default; advanced ones are off", () => {
  const on = enabledModules(null);
  for (const k of ["petty", "inventory", "wages", "assets", "reports", "invoicing"] as const) assert.ok(on.has(k), k);
  for (const k of ["payments", "reminders", "bank", "payroll", "tax"] as const) assert.ok(!on.has(k), k);
  assert.equal(DEFAULT_MODULES.length, 6);
});

test("dependent modules switch off with their parent, and unknown keys are ignored", () => {
  assert.ok(enabledModules(["invoicing", "payments"]).has("payments"));
  assert.ok(!enabledModules(["payments", "reminders"]).has("payments"), "payments needs invoicing");
  assert.deepEqual([...enabledModules(["bank", "nonsense"])], ["bank"]);
  assert.ok(hasModule({ modules: ["tax"] }, "tax"));
  assert.ok(!hasModule({ modules: [] }, "reports"));
});

test("pages map to their module", () => {
  assert.equal(moduleForPath("/payroll/annual"), "payroll");
  assert.equal(moduleForPath("/books/payroll"), "wages");
  assert.equal(moduleForPath("/books/cash"), null);
  assert.equal(moduleForPath("/reports/balance-sheet"), "reports");
  assert.equal(moduleForPath("/taxes"), null, "prefix match is per path segment");
  assert.equal(moduleForPath("/dashboard"), null);
});
