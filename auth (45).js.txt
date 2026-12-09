// ============================================================
// INDIGENE Study Console: Auth module (Supabase)
// Same function names as before, so the pages keep working.
// Pages also import doc / getDoc / setDoc ... from here (Firestore-style, saved in Supabase).
// ============================================================
import { supabase } from "./supa.js";
import { makeFs } from "./fs-core.js";

const fsx = makeFs(supabase);
export const { db, doc, collection, getDoc, getDocs, setDoc, updateDoc, deleteDoc, onSnapshot, serverTimestamp, enableIndexedDbPersistence } = fsx;

// ---------- the signed-in student (shaped like the old Firebase user) ----------
function wrap(u) {
  if (!u) return null;
  const m = u.user_metadata || {};
  return {
    uid: u.id,
    email: u.email || "",
    displayName: m.name || m.full_name || "",
    emailVerified: !!u.email_confirmed_at,
    photoURL: m.avatar_url || null,
    getIdToken: async () => {
      const { data } = await supabase.auth.getSession();
      return (data && data.session && data.session.access_token) || "";
    },
  };
}

let current = null, ready = false, lastUid = undefined;
const listeners = new Set();
export const auth = { get currentUser() { return current; } };

supabase.auth.onAuthStateChange((_event, session) => {
  const u = wrap(session && session.user);
  const uid = u ? u.uid : null;
  current = u;
  if (ready && uid === lastUid) return;          // token refresh etc: nobody needs to know
  ready = true; lastUid = uid;
  setTimeout(() => listeners.forEach((cb) => { try { cb(current); } catch (e) { console.error(e); } }), 0);
});

export function onAuthStateChanged(_auth, cb) {
  listeners.add(cb);
  if (ready) setTimeout(() => { if (listeners.has(cb)) cb(current); }, 0);
  return () => listeners.delete(cb);
}

// Supabase errors -> the same codes the pages already understand
function fail(error) {
  const c = String((error && (error.code || error.error_code)) || "");
  const msg = String((error && error.message) || "");
  let code = "auth/unknown";
  if (c === "invalid_credentials" || /invalid login credentials/i.test(msg)) code = "auth/invalid-credential";
  else if (c === "user_already_exists" || c === "email_exists" || /already (been )?registered/i.test(msg)) code = "auth/email-already-in-use";
  else if (c === "weak_password" || /password should be/i.test(msg)) code = "auth/weak-password";
  else if (c === "email_not_confirmed") code = "auth/email-not-confirmed";
  else if (c === "validation_failed" || c === "email_address_invalid" || /invalid.*email|email.*invalid/i.test(msg)) code = "auth/invalid-email";
  else if (c === "over_request_rate_limit" || c === "over_email_send_rate_limit" || c === "over_sms_send_rate_limit" || (error && error.status === 429)) code = "auth/too-many-requests";
  else if (/fetch|network|load failed/i.test(msg) || (error && error.status === 0)) code = "auth/network-request-failed";
  const e = new Error(msg || code); e.code = code; e.raw = error; return e;
}

// Creates the profile document the first time someone signs in
async function ensureUserDoc(user, extra = {}) {
  extra = Object.fromEntries(Object.entries(extra).filter(([, v]) => v !== undefined && v !== null && v !== "" && !(typeof v === "number" && isNaN(v))));
  const ref = doc(db, "users", user.uid);
  const snap = await getDoc(ref);
  if (!snap.exists()) {
    // A student from the old site finds their saved details waiting under their email
    let old = null;
    try {
      const ls = await getDoc(doc(db, "legacyUsers", String(user.email || "").trim().toLowerCase()));
      if (ls.exists()) old = ls.data();
    } catch (e) {}
    await setDoc(ref, {
      name: user.displayName || (old && old.name) || "",
      email: user.email,
      ...(old ? { department: old.department, level: old.level, progress: old.progress || {} } : { progress: {} }),
      ...extra,                 // department + level typed on the register form win over the old ones
      plan: "free",
      createdAt: serverTimestamp(),
    });
  }
}

export async function registerWithEmail(name, email, password, department, level) {
  const { data, error } = await supabase.auth.signUp({ email, password, options: { data: { name } } });
  if (error) throw fail(error);
  if (!data.session) {      // "Confirm email" is switched on in Supabase: the student must open the email first
    const e = new Error("confirm email"); e.code = "auth/email-not-confirmed"; throw e;
  }
  const user = wrap(data.user); user.displayName = name || user.displayName;
  await ensureUserDoc(user, { department, level: Number(level) });
  return user;
}

// Department + level live in the "users" document
export async function getUserProfile(uid) {
  const snap = await getDoc(doc(db, "users", uid));
  return snap.exists() ? snap.data() : null;
}

export function hasProfile(profile) {
  return !!(profile && profile.department && profile.level);
}

export async function saveProfile(department, level) {
  const user = auth.currentUser;
  if (!user) throw new Error("Not signed in");
  await setDoc(doc(db, "users", user.uid), {
    name: user.displayName || "", email: user.email || "",
    department, level: Number(level), profileCompletedAt: serverTimestamp(),
  }, { merge: true });
}

// Fills in name + email on older documents that were saved without them
export async function syncIdentity() {
  const user = auth.currentUser;
  if (!user) return;
  await setDoc(doc(db, "users", user.uid), { name: user.displayName || "", email: user.email || "" }, { merge: true });
}

export async function loginWithEmail(email, password) {
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) throw fail(error);
  return wrap(data.user);
}

// Google sign-in leaves the page and comes back to login.html, which saves the login and then opens the home page.
// (It must not return straight to index.html: the home page rewrites the address bar on load and erases the sign-in token.)
export async function loginWithGoogle(next) {
  const { error } = await supabase.auth.signInWithOAuth({
    provider: "google",
    options: { redirectTo: location.origin + (typeof next === "string" && next.charAt(0) === "/" ? next : "/login.html") },
  });
  if (error) throw fail(error);
  return new Promise(() => {});   // the browser is leaving for Google; nothing after this should run
}

// Emails the student a link to choose a new password (opens reset.html)
export async function resetPassword(email) {
  const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: location.origin + "/reset.html" });
  if (error) throw fail(error);
}

export function logout() {
  try { localStorage.removeItem("indigene_authed"); } catch (e) {}
  return supabase.auth.signOut();
}

// Call on any page to react to login state
export function watchAuthState(callback) {
  return onAuthStateChanged(auth, (user) => {
    try {
      if (user) localStorage.setItem("indigene_authed", "1");
      else localStorage.removeItem("indigene_authed");
    } catch (e) {}
    callback(user);
  });
}

// Save a CBT score/progress entry for the logged-in student
export async function saveProgress(courseId, data) {
  const user = auth.currentUser;
  if (!user) return;
  const snap = await getDoc(doc(db, "users", user.uid));
  const existing = snap.exists() ? snap.data().progress || {} : {};
  existing[courseId] = { ...data, updatedAt: new Date().toISOString() };
  await setDoc(doc(db, "users", user.uid), { progress: existing }, { merge: true });
}

export function friendlyError(code) {
  if (code && typeof code === "object") code = code.code;
  const map = {
    "auth/email-already-in-use": "That email is already registered. Try logging in instead.",
    "auth/invalid-email": "That email address doesn't look right.",
    "auth/weak-password": "Password should be at least 6 characters.",
    "auth/user-not-found": "No account found with that email.",
    "auth/wrong-password": "Incorrect password.",
    "auth/invalid-credential": "Incorrect email or password. If you had an account on the old version, tap Create account and use the same email. Your premium and details come back.",
    "auth/email-not-confirmed": "Open the email we sent you and tap the link first, then log in.",
    "auth/too-many-requests": "Too many tries. Wait a few minutes and try again.",
    "auth/network-request-failed": "No internet connection. Check your network and try again.",
  };
  return map[code] || `Something went wrong (${code || "unknown error"}). Screenshot this for support.`;
}
