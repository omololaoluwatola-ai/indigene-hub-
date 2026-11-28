// INDIGENE payment helper for premium.html (talks to the indigene-pay Worker)
// Put your Worker address below, no slash at the end.
export const PAY_API = "https://pay.indigene.com.ng";

// planId: "1w" | "2w" | "1m" | "sem"; idToken: await auth.currentUser.getIdToken()
export async function startCheckout(planId, idToken) {
  const r = await fetch(PAY_API + "/init", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + idToken },
    body: JSON.stringify({ plan: planId }),
  });
  const d = await r.json();
  if (!r.ok || !d.url) throw new Error(d.error || "Could not start payment");
  location.href = d.url;
}

// Call on premium.html load. Returns null if the student did not just come back from Paystack.
// The reference is also kept on the phone, so a login in between does not lose it.
const KEY = "indigene_pay_ref";
export function rememberReturn() {
  const q = new URLSearchParams(location.search);
  const ref = q.get("reference") || q.get("trxref");
  if (ref) { try { localStorage.setItem(KEY, ref); } catch (e) {} history.replaceState({}, "", location.pathname); }
  try { return localStorage.getItem(KEY); } catch (e) { return null; }
}
export async function confirmReturn(idToken) {
  const ref = rememberReturn();
  if (!ref) return null;
  const r = await fetch(PAY_API + "/verify", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + idToken },
    body: JSON.stringify({ reference: ref }),
  });
  const d = await r.json();
  if (d.ok || d.status === "abandoned" || d.status === "failed" || d.error === "not_your_payment") {
    try { localStorage.removeItem(KEY); } catch (e) {}
  }
  d.reference = ref;
  return d;
}
