// INDIGENE shared premium lock — ONE lock for every CBT and every Past Questions page.
//
// Who can open it:
//   1. Paystack (the payment Worker writes premiumUnlocks/{email})
//   2. You, from admin.html (writes the same premiumUnlocks/{email})
// Both write { email, premium: true, untilMs, days }. This file only READS it.
// (Old accounts with users/{uid}.plan = "premium" + premiumUntil still count, same as the home page.)
//
// LOCK SWITCHES (set in admin.html): config/settings.lock100 and config/settings.lock200.
// Each level is locked on its own. A page finds its level from its course code (PHS201 = 200 level,
// BIO101 = 100 level), taken from the file name, so no CBT or past-question page needs editing.
// While a level's switch is not true, everything in that level stays open.
// Old setting config/settings.monetizationActive still works as the fallback for a level whose own switch was never set.
//
// ---- Use on a Past Questions page (pastquestions/chm101.html) ----
//
//   <div id="gate"></div>
//   <script type="module">
//     import { requirePremium } from "../premium.js";
//     const ok = await requirePremium(document.getElementById("gate"));
//     if (ok) { /* start the past questions here */ }
//   </script>
//
// ---- Use at the end of a free CBT run ----
//
//   import { openUpgradeOverlay } from "../premium.js";
//   openUpgradeOverlay();   // plans + Subscribe button; Close brings them back to the quiz

import { auth, db, onAuthStateChanged, doc, getDoc, onSnapshot, enableIndexedDbPersistence } from "./auth.js";

// Lets Firestore answer from its saved copy when the phone is offline (last known state).
try { enableIndexedDbPersistence(db).catch(() => {}); } catch (e) { /* ignore */ }

export const PLANS = [
  { id: "1w",  label: "1 week",   days: 7,   price: 500,  kobo: 50000 },
  { id: "2w",  label: "2 weeks",  days: 14,  price: 1000, kobo: 100000 },
  { id: "1m",  label: "Monthly",  days: 30,  price: 1500, kobo: 150000 },
  { id: "sem", label: "Semester", days: 120, price: 5000, kobo: 500000, badge: "Best value" },
];

const naira = (n) => "₦" + Number(n).toLocaleString("en-NG");

function withTimeout(promise, ms = 6000) {
  return Promise.race([promise, new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), ms))]);
}

const toMs = (v) => (v && typeof v.toMillis === "function" ? v.toMillis() : Number(v) || 0);

// ---------- lock switches (one per level) ----------
// A page opens at once with the settings saved on the phone, while a live connection watches
// config/settings. If the real setting is different, the page refreshes itself and follows it.
const CACHE_KEY = "indigene_lock_levels";
const TRIAL_KEY = "indigene_trial_until";   // config/settings.trialUntilMs: everyone is open until this date
const FIRST_WAIT = 2500; // only for a phone that has nothing saved yet

// 100, 200, or 0 when the level cannot be told. Looks at the text given (BIO101, phs201-general),
// then at the file name of the page that is open.
export function levelOf(text) {
  const find = (t) => {
    const m = String(t || "").toLowerCase().match(/[a-z]{2,4}[\s_-]?([12])\d\d(?!\d)/);
    return m ? Number(m[1]) * 100 : 0;
  };
  if (typeof text === "number") return text === 100 || text === 200 ? text : 0;
  let l = find(text);
  if (!l) { try { l = find(location.pathname.split("/").pop()); } catch (e) { l = 0; } }
  return l;
}
const pageLevel = levelOf();

// reads the settings document into { l100, l200, legacy }; a level without its own switch follows the old one
function settingsFrom(d) {
  const legacy = d.monetizationActive === true;
  return {
    l100: typeof d.lock100 === "boolean" ? d.lock100 : legacy,
    l200: typeof d.lock200 === "boolean" ? d.lock200 : legacy,
    legacy
  };
}
const pick = (s, level) => (level === 100 ? s.l100 : level === 200 ? s.l200 : s.legacy);

function readCache() {
  try {
    const o = JSON.parse(localStorage.getItem(CACHE_KEY) || "null");
    if (o && typeof o.l100 === "boolean" && typeof o.l200 === "boolean") return { l100: o.l100, l200: o.l200, legacy: o.legacy === true };
  } catch (e) {}
  return null;
}
// returns true only if the value really got saved (guards the refresh against looping)
function writeCache(s) {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify({ l100: s.l100, l200: s.l200, legacy: s.legacy, ts: Date.now() }));
    const r = readCache();
    return !!r && r.l100 === s.l100 && r.l200 === s.l200 && r.legacy === s.legacy;
  } catch (e) { return false; }
}
function readTrial() {
  try { return Number(localStorage.getItem(TRIAL_KEY)) || 0; } catch (e) { return 0; }
}
function writeTrial(ms) {
  try { if (ms) localStorage.setItem(TRIAL_KEY, String(ms)); else localStorage.removeItem(TRIAL_KEY); } catch (e) {}
}
// locks are enforced only when the switch is on AND the free-days window (if any) is over
const effective = (raw) => raw === true && Date.now() >= readTrial();

const usedBy = new Map(); // level -> the answer this page is already running on
let first;
const firstAnswer = new Promise((resolve) => { first = resolve; });

let stopWatch = null, watchDone = false;
try {
  stopWatch = onSnapshot(doc(db, "config", "settings"), { includeMetadataChanges: true }, (snap) => {
    if (snap.metadata.fromCache) return; // wait for the real server value
    const d = snap.exists() ? snap.data() : {};
    writeTrial(Number(d.trialUntilMs) || 0);
    const s = settingsFrom(d);
    const saved = writeCache(s);
    first(s);
    let changed = false;
    usedBy.forEach((old, lvl) => {
      const v = effective(pick(s, lvl));
      if (v !== old) { usedBy.set(lvl, v); changed = true; }
    });
    if (changed && saved) location.reload();
    // This page's level is locked for real (server confirmed, free days over): stop re-checking every minute to save data.
    // The switch is read again each time a page opens, so a later OFF is still picked up.
    if (effective(pick(s, pageLevel)) === true && saved) { watchDone = true; if (stopWatch) stopWatch(); }
  }, () => { /* no permission or no network: keep the saved setting */ });
  if (watchDone && stopWatch) stopWatch();
} catch (e) { /* keep the saved setting */ }

// true when locks are being enforced for this level. false = dormant (or free days running), everything open.
// Pass a course code or level to ask about another level; with nothing it uses the open page.
export async function isMonetizationActive(which) {
  const level = levelOf(which);
  if (usedBy.has(level)) return usedBy.get(level);
  const raw = readCache();
  let value;
  if (raw === null) {
    try { value = effective(pick(await withTimeout(firstAnswer, FIRST_WAIT), level)); } catch (e) { value = false; }
  } else {
    value = effective(pick(raw, level));
  }
  usedBy.set(level, value);
  return value;
}

// ---------- who is signed in ----------
export function waitForUser() {
  return new Promise((resolve) => {
    const unsub = onAuthStateChanged(auth, (user) => { unsub(); resolve(user); });
  });
}

// ---------- the lock itself ----------
// The check always asks Firestore live (a tiny read). Only when the phone truly cannot reach it
// does a short saved copy of the last good check keep a PAID student going, for OFFLINE_DAYS at most.
const ENT_KEY = "indigene_premium_ent";
const OFFLINE_DAYS = 2;
function readEnt() {
  try { return JSON.parse(localStorage.getItem(ENT_KEY) || "null"); } catch (e) { return null; }
}
function saveEnt(email, until) {
  try { localStorage.setItem(ENT_KEY, JSON.stringify({ email, until, checkedAt: Date.now() })); } catch (e) {}
}
function clearEnt() {
  try { localStorage.removeItem(ENT_KEY); } catch (e) {}
}

// Returns { loggedIn, premium, until, offline }
export async function getPremiumState() {
  const user = await waitForUser();
  if (!user) return { loggedIn: false, premium: false, until: 0, offline: false };
  const email = String(user.email || "").trim().toLowerCase();
  const reads = await Promise.allSettled([
    email ? withTimeout(getDoc(doc(db, "premiumUnlocks", email))) : Promise.resolve(null),
    withTimeout(getDoc(doc(db, "users", user.uid))),
  ]);
  const now = Date.now();
  // an answer counts only if it came from the server, not from the phone's old saved copy
  const live = (r) => r.status === "fulfilled" && (r.value === null || !(r.value.metadata && r.value.metadata.fromCache));
  const snapOf = (r) => (live(r) && r.value && r.value.exists() ? r.value.data() : null);
  let premium = false, until = 0;

  const pu = snapOf(reads[0]);
  if (pu && pu.premium === true) {
    const u = Number(pu.untilMs) || 0;
    if (!u || u > now) { premium = true; until = u; }
  }
  const us = snapOf(reads[1]);
  if (us && us.plan === "premium") {
    const u = toMs(us.premiumUntil);
    if (!u || u > now) { premium = true; until = Math.max(until, u); }
  }

  if (premium) { if (email) saveEnt(email, until); return { loggedIn: true, premium: true, until, offline: false }; }

  // The server said "not premium" for the email record: the saved copy is no longer trusted.
  if (live(reads[0])) clearEnt();
  if (live(reads[0]) && live(reads[1])) return { loggedIn: true, premium: false, until: 0, offline: false };

  // Could not reach the server. A paid student keeps going on the saved copy for a short time.
  const ent = readEnt();
  const fresh = ent && ent.email === email && now >= ent.checkedAt - 300000 && now - ent.checkedAt <= OFFLINE_DAYS * 86400000;
  if (fresh && (!ent.until || ent.until > now)) return { loggedIn: true, premium: true, until: ent.until || 0, offline: false };
  return { loggedIn: true, premium: false, until: 0, offline: true };
}

// Returns { ok: true } or { ok: false, reason: "login" | "premium" | "offline" }
export async function checkPremiumAccess(which) {
  let active;
  try { active = await isMonetizationActive(which); } catch (e) { active = false; }
  if (!active) return { ok: true };
  const s = await getPremiumState();
  if (!s.loggedIn) return { ok: false, reason: "login" };
  if (s.premium) return { ok: true, until: s.until };
  return { ok: false, reason: s.offline ? "offline" : "premium" };
}

// One call for a premium-only page. Draws the lock screen itself. Resolves true if the page may start.
export async function requirePremium(container) {
  const r = await checkPremiumAccess();
  if (r.ok) return true;
  if (container) renderPremiumLock(container, r.reason);
  return false;
}

// ---------- screens ----------
const BOX = "background:#161616;border-radius:12px;padding:30px 20px;text-align:center;color:#eee;font-family:-apple-system,sans-serif;";
const BTN = "display:inline-block;background:#ffb703;color:#111;font-weight:700;padding:12px 24px;border-radius:8px;text-decoration:none;";

function plansHtml() {
  return PLANS.map((p) =>
    `<div style="display:flex;justify-content:space-between;gap:12px;padding:10px 12px;margin:6px 0;border:1px solid #2c2c2c;border-radius:8px;font-size:14px;">` +
    `<span>${p.label}</span><b style="color:#ffb703;">${naira(p.price)}</b></div>`
  ).join("");
}

export function renderPremiumLock(container, reason) {
  if (reason === "login") {
    container.innerHTML = `<div style="${BOX}"><div style="font-size:40px;margin-bottom:10px;">🔑</div>
      <h3 style="color:#ffb703;margin:0 0 10px 0;">Please log in</h3>
      <p style="color:#aaa;margin:0 0 18px 0;">You need an INDIGENE account to open this.</p>
      <a href="/login.html" style="${BTN}">Log In</a></div>`;
  } else if (reason === "offline") {
    container.innerHTML = `<div style="${BOX}"><div style="font-size:40px;margin-bottom:10px;">📶</div>
      <h3 style="color:#ffb703;margin:0 0 10px 0;">Connect once to verify access</h3>
      <p style="color:#aaa;margin:0;">This phone has not checked in online yet. Connect to the internet once, then try again.</p></div>`;
  } else {
    container.innerHTML = `<div style="${BOX}"><div style="font-size:40px;margin-bottom:10px;">🔒</div>
      <h3 style="color:#ffb703;margin:0 0 10px 0;">Premium only</h3>
      <p style="color:#aaa;margin:0 0 14px 0;">Subscribe to open the past questions and every full CBT.</p>
      <div style="text-align:left;margin:0 0 18px 0;">${plansHtml()}</div>
      <a href="/premium.html" style="${BTN}">Subscribe</a></div>`;
  }
}

// In-page screen for the end of a free run. Close just removes it.
export function openUpgradeOverlay(message) {
  if (document.getElementById("indigene-upgrade")) return;
  const wrap = document.createElement("div");
  wrap.id = "indigene-upgrade";
  wrap.style.cssText = "position:fixed;inset:0;z-index:99999;background:rgba(0,0,0,.82);display:flex;align-items:center;justify-content:center;padding:18px;";
  wrap.innerHTML = `<div style="${BOX}width:100%;max-width:380px;box-sizing:border-box;">
    <h3 style="color:#ffb703;margin:0 0 10px 0;">Want the rest?</h3>
    <p style="color:#aaa;margin:0 0 14px 0;">${message || "This was the free part. Subscribe to open every topic, the full CBT and the past questions."}</p>
    <div style="text-align:left;margin:0 0 18px 0;">${plansHtml()}</div>
    <a href="/premium.html" style="${BTN}width:100%;box-sizing:border-box;">Subscribe</a>
    <button id="indigene-upgrade-x" type="button" style="margin-top:12px;width:100%;padding:12px;border-radius:8px;border:1px solid #333;background:transparent;color:#bbb;font-size:14px;cursor:pointer;">Close</button>
  </div>`;
  document.body.appendChild(wrap);
  document.getElementById("indigene-upgrade-x").onclick = () => wrap.remove();
}

export { auth, db };
