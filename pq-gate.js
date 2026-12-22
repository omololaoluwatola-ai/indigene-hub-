// INDIGENE Past Questions gate
// One shared file for EVERY page in /pastquestions. Each page already asks this file
// "may this student in?" when it opens, so the lock is switched on here, once,
// and no past-question page ever needs to be uploaded again.
//
// While a level's switch is OFF (config/settings.lock100 for 100 level, lock200 for 200 level)
// everybody gets in for that level, exactly like cbt-lock.js. The day you switch a level
// on in admin.html, its Past Questions become premium only, with no re-upload.
//
// Premium means the same as on index.html:
//   users/{uid}.plan === "premium" and premiumUntil still in the future (or no end date)
//   OR premiumUnlocks/{email} with premium: true and untilMs still in the future (or no end date)
//
// Page use (already in every past-question page):
//   const r = await pqAccess("BIO101");
//   if (r.blocked) { show pqLockHTML(r.reason) } else { start }

// One check for the whole site: premium.js (live check, short saved copy if the phone has no network).
import { isMonetizationActive, getPremiumState } from "./premium.js";

export async function pqAccess(courseCode) {
  try {
    if (!(await isMonetizationActive(courseCode))) return { blocked: false };
    const s = await getPremiumState();
    if (!s.loggedIn) return { blocked: true, reason: "login" };
    if (s.premium) return { blocked: false };
    return { blocked: true, reason: s.offline ? "offline" : "premium" };
  } catch (e) {
    return { blocked: true, reason: "offline" };
  }
}

export function pqLockHTML(reason) {
  const btn = (href, label) =>
    `<a href="${href}" style="display:inline-block;margin-top:16px;background:linear-gradient(135deg,#ff6a1a,#e8350f);color:#fff;font-weight:800;padding:14px 26px;border-radius:14px;text-decoration:none;letter-spacing:.02em">${label}</a>`;
  const box = (title, text, action) =>
    `<div style="max-width:380px;margin:0 auto;background:#130a05;border:1.5px solid #6b3a1a;border-radius:20px;padding:26px 20px">
       <div style="font-family:Orbitron,sans-serif;font-weight:800;font-size:20px;color:#ffc24a;margin-bottom:8px">${title}</div>
       <div style="color:#bf9d86;line-height:1.5">${text}</div>${action}</div>`;
  if (reason === "login") return box("Log in first", "Past Questions are for INDIGENE students with an account.", btn("../login.html", "Log in"));
  if (reason === "offline") return box("Connect once", "We could not check your plan and this phone has no recent check saved. Connect to the internet once and refresh.", btn("", "Refresh"));
  return box("Past Questions are premium", "Get a plan to practise every past question with timer, grades and full corrections.", btn("../premium.html", "See plans"));
}
