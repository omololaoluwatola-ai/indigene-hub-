// INDIGENE: turns the Firebase backup file (made by export.html) into rows for the Supabase "docs" table.
// Pure function so it can be tested. import.html does the uploading.
const KEEP = ["premiumUnlocks", "mockUnlocks", "mockResults", "mockAttempts", "mockAnswers", "mockPages", "mockIndex", "mockSwitches", "config", "payments"];
const ms = (v) => (v && typeof v === "object" && typeof v.__t === "number" ? v.__t : typeof v === "number" ? v : 0);

export function planImport(backup, now = Date.now()) {
  const cols = (backup && backup.collections) || {};
  const rows = [], summary = {};
  const add = (collection, id, data) => { rows.push({ collection, id, data }); summary[collection] = (summary[collection] || 0) + 1; };

  for (const c of KEEP) for (const [id, data] of Object.entries(cols[c] || {})) add(c, id, data);

  const have = (email) => ms((cols.premiumUnlocks && cols.premiumUnlocks[email] || {}).untilMs);
  for (const [uid, u] of Object.entries(cols.users || {})) {
    const email = String((u && u.email) || "").trim().toLowerCase();
    if (!email) { summary.skippedNoEmail = (summary.skippedNoEmail || 0) + 1; continue; }
    add("legacyUsers", email, {
      name: u.name || "", email, department: u.department || "", level: u.level || null,
      progress: u.progress || {}, oldUid: uid,
    });
    // an old account that was made premium on the user record itself keeps its time
    const until = ms(u.premiumUntil);
    if (u.plan === "premium" && until > now && until > have(email)) {
      add("premiumUnlocks", email, { email, premium: true, days: 0, untilMs: until, updatedAt: { __t: now }, from: "old-account" });
      summary.premiumFromAccounts = (summary.premiumFromAccounts || 0) + 1;
    }
  }
  return { rows, summary };
}
