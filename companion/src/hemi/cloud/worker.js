// Hemi's small server on Cloudflare. It answers only the addresses under /api/. Every other
// address is a file of the website, which Cloudflare serves without running this at all.
//
// Rules for every route here:
// - Nothing a person said, as sound or as words, is logged or stored.
// - Every call to an AI model is charged to the day's budget first (budget.js), and refused
//   when the budget is used up.
// - Only Hemi's own pages may ask. See visitors.js for what that does and does not stop.
import { DurableObject } from "cloudflare:workers";
import { about } from "./about.js";
import { correct, correctMoney, locked, spend, spendMoney, spendWeb, used, webLeft, wrongCode } from "./budget.js";
import { build } from "./build.js";
import { chat } from "./chat.js";
import { checkOwner } from "./claude.js";
import { think } from "./think.js";
import { prompt } from "./prompt.js";
import { sum } from "./sum.js";
import { fromHemi, visitorOf } from "./visitors.js";
import { words } from "./words.js";

const ROUTES = { "/api/words": words, "/api/think": think, "/api/prompt": prompt, "/api/sum": sum, "/api/about": about, "/api/build": build, "/api/chat": chat, "/api/owner": checkOwner };

// The one object that holds the day's counts. Cloudflare runs a single copy of it and lets
// one request in at a time, so two visitors cannot both take the last of the allowance.
export class Budget extends DurableObject {
  spend(kind, neurons, visitor, refused) { return spend(this.ctx.storage, Date.now(), kind, neurons, visitor, refused); }
  correct(kind, estimate, actual, visitor, payer) { return correct(this.ctx.storage, Date.now(), kind, estimate, actual, visitor, payer); }
  spendMoney(amount, kind) { return spendMoney(this.ctx.storage, Date.now(), amount, kind); }
  correctMoney(estimate, actual, kind) { return correctMoney(this.ctx.storage, Date.now(), estimate, actual, kind); }
  webLeft(amount, visitor) { return webLeft(this.ctx.storage, Date.now(), amount, visitor); }
  spendWeb(amount, visitor) { return spendWeb(this.ctx.storage, Date.now(), amount, visitor); }
  wrongCode(visitor) { return wrongCode(this.ctx.storage, Date.now(), visitor); }
  locked(visitor) { return locked(this.ctx.storage, Date.now(), visitor); }
  used() { return used(this.ctx.storage, Date.now()); }
}

export default {
  async fetch(request, env) {
    const route = ROUTES[new URL(request.url).pathname];
    if (!route) return Response.json({ problem: "not-found" }, { status: 404 });
    if (!fromHemi(request)) return Response.json({ problem: "not-hemi" }, { status: 403 });
    const visitor = await visitorOf(request);
    const counts = env.BUDGET.get(env.BUDGET.idFromName("day"));
    const budget = {
      spend: (kind, neurons, refused) => counts.spend(kind, neurons, visitor, refused),
      correct: (kind, estimate, actual, payer) => counts.correct(kind, estimate, actual, visitor, payer),
      spendMoney: (amount, kind) => counts.spendMoney(amount, kind),
      correctMoney: (estimate, actual, kind) => counts.correctMoney(estimate, actual, kind),
      webLeft: (amount) => counts.webLeft(amount, visitor),
      spendWeb: (amount) => counts.spendWeb(amount, visitor),
      wrongCode: () => counts.wrongCode(visitor),
      locked: () => counts.locked(visitor),
    };
    return route(request, env, budget);
  },
};
