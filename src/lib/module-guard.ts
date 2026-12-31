import "server-only";
import { requireBusiness, type Role } from "./auth";
import { back } from "./flash";
import { MODULES, hasModule, type ModuleKey } from "./modules";

export const moduleOffMessage = (k: ModuleKey) => `${MODULES[k].name} is switched off for this business. An owner can turn it on in Business setup, under Modules.`;

/** requireBusiness, plus a check that the module is on. For server actions: sends the person back with a message. */
export async function requireModule(k: ModuleKey, min: Role = "viewer") {
  const ctx = await requireBusiness(min);
  if (!hasModule(ctx.business, k)) back("/dashboard", "err", moduleOffMessage(k));
  return ctx;
}

/** For route handlers (downloads): null when the module is off, so the caller answers 404. */
export async function moduleCtx(k: ModuleKey, min: Role = "viewer") {
  const ctx = await requireBusiness(min);
  return hasModule(ctx.business, k) ? ctx : null;
}
