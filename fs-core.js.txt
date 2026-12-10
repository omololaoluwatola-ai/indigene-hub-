// INDIGENE: a Firestore-style layer on top of Supabase (table public.docs).
// Pages keep calling doc / getDoc / setDoc / updateDoc / deleteDoc / getDocs / onSnapshot as before.
// makeFs(client) returns the functions; auth.js builds it once with the real Supabase client.

class Ts {
  constructor(ms) { this._ms = ms; }
  toMillis() { return this._ms; }
  toDate() { return new Date(this._ms); }
  get seconds() { return Math.floor(this._ms / 1000); }
  get nanoseconds() { return (this._ms % 1000) * 1e6; }
  valueOf() { return this._ms; }
}

export const serverTimestamp = () => ({ __sv: true });

// JS value -> JSON stored in Supabase
function enc(v) {
  if (v === undefined) return undefined;
  if (v === null || typeof v !== "object") return v;
  if (v instanceof Ts) return { __t: v._ms };
  if (v instanceof Date) return { __t: v.getTime() };
  if (Array.isArray(v)) return v.map((x) => { const e = enc(x); return e === undefined ? null : e; });
  if (v.__sv === true && Object.keys(v).length === 1) return v;
  if (typeof v.toMillis === "function") return { __t: v.toMillis() };
  const o = {};
  for (const k of Object.keys(v)) { const e = enc(v[k]); if (e !== undefined) o[k] = e; }
  return o;
}
// JSON from Supabase -> JS value (timestamps come back with toMillis())
function dec(v) {
  if (v === null || typeof v !== "object") return v;
  if (Array.isArray(v)) return v.map(dec);
  const ks = Object.keys(v);
  if (ks.length === 1 && ks[0] === "__t" && typeof v.__t === "number") return new Ts(v.__t);
  const o = {};
  for (const k of ks) o[k] = dec(v[k]);
  return o;
}

// Small documents are also kept on the phone so a locked or paying student is still recognised offline.
const CACHEABLE = new Set(["users", "premiumUnlocks", "mockUnlocks", "config", "mockSwitches", "cbtUsage", "sessions"]);
const ck = (r) => "indigene_fs1:" + r.collection + "/" + r.id;
function readCache(r) {
  if (!CACHEABLE.has(r.collection)) return null;
  try { const s = localStorage.getItem(ck(r)); return s ? JSON.parse(s) : null; } catch (e) { return null; }
}
function writeCache(r, exists, raw) {
  if (!CACHEABLE.has(r.collection)) return;
  try { localStorage.setItem(ck(r), JSON.stringify({ e: exists, d: raw === undefined ? null : raw })); } catch (e) {}
}
function dropCache(r) { try { localStorage.removeItem(ck(r)); } catch (e) {} }

const isNet = (e, status) =>
  !!e && (status === 0 || status >= 500 || (!e.code && /fetch|network|load failed|timeout|abort|connection/i.test(String(e.message || ""))));

function mkErr(e) {
  const msg = String((e && e.message) || "error");
  let code = "unknown";
  if (e && (e.code === "42501" || /row-level security|permission denied|not allowed/i.test(msg))) code = "permission-denied";
  else if (e && e.code === "P0002") code = "not-found";
  else if (isNet(e, e && e.status)) code = "unavailable";
  const x = new Error(msg); x.code = code; x.raw = e; return x;
}

// how often a watched document is re-checked (ms). Polling keeps the free plan's connection limit safe.
const WATCH_MS = { sessions: 45000, mockSwitches: 8000, config: 60000, premiumUnlocks: 60000, mockUnlocks: 60000 };

export function makeFs(sb, opt = {}) {
  const db = { type: "supabase" };

  function doc(_d, ...segs) {
    if (segs.length < 2) throw new Error("doc needs a collection and an id");
    return { type: "document", id: String(segs[segs.length - 1]), collection: segs.slice(0, -1).join("/"), path: segs.join("/") };
  }
  function collection(_d, ...segs) {
    if (!segs.length) throw new Error("collection needs a name");
    return { type: "collection", collection: segs.join("/"), path: segs.join("/") };
  }
  const snap = (ref, exists, raw, fromCache) => ({
    id: ref.id, ref, metadata: { fromCache: !!fromCache, hasPendingWrites: false },
    exists: () => exists, data: () => (exists ? dec(raw) : undefined), _raw: raw,
  });

  async function getDoc(ref) {
    const { data, error, status } = await sb.from("docs").select("data")
      .eq("collection", ref.collection).eq("id", ref.id).maybeSingle();
    if (error) {
      if (isNet(error, status)) { const c = readCache(ref); if (c) return snap(ref, !!c.e, c.d === null ? undefined : c.d, true); }
      throw mkErr(Object.assign({}, error, { status }));
    }
    const exists = !!data;
    writeCache(ref, exists, exists ? data.data : undefined);
    return snap(ref, exists, exists ? data.data : undefined, false);
  }

  async function getDocs(col) {
    const rows = []; const PAGE = 1000;
    for (let from = 0; ; from += PAGE) {
      const { data, error, status } = await sb.from("docs").select("id,data")
        .eq("collection", col.collection).order("id", { ascending: true }).range(from, from + PAGE - 1);
      if (error) throw mkErr(Object.assign({}, error, { status }));
      rows.push(...data);
      if (data.length < PAGE) break;
    }
    const docs = rows.map((r) => snap({ type: "document", id: r.id, collection: col.collection, path: col.collection + "/" + r.id }, true, r.data, false));
    return { docs, size: docs.length, empty: docs.length === 0, forEach: (f) => docs.forEach(f) };
  }

  async function setDoc(ref, data, opts) {
    const payload = enc(data);
    if (opts && opts.merge) {
      const { error, status } = await sb.rpc("doc_merge", { p_collection: ref.collection, p_id: ref.id, p_data: payload });
      if (error) throw mkErr(Object.assign({}, error, { status }));
    } else {
      const { error, status } = await sb.from("docs").upsert({ collection: ref.collection, id: ref.id, data: payload }, { onConflict: "collection,id" });
      if (error) throw mkErr(Object.assign({}, error, { status }));
    }
    dropCache(ref);
  }

  async function updateDoc(ref, data) {
    const { error, status } = await sb.rpc("doc_patch", { p_collection: ref.collection, p_id: ref.id, p_data: enc(data) });
    if (error) throw mkErr(Object.assign({}, error, { status }));
    dropCache(ref);
  }

  async function deleteDoc(ref) {
    const { error, status } = await sb.from("docs").delete().eq("collection", ref.collection).eq("id", ref.id);
    if (error) throw mkErr(Object.assign({}, error, { status }));
    dropCache(ref);
  }

  // Watches one document by checking it again every few seconds while the page is open and visible.
  function onSnapshot(ref, next, errCb, extra) {
    // Firestore style: onSnapshot(ref, options, onNext, onError). The options object is skipped.
    if (typeof next !== "function") { next = errCb; errCb = extra; }
    if (typeof next !== "function") return () => {};
    let stop = false, last = null, timer = null, busy = false;
    const gap = opt.watchMs || WATCH_MS[ref.collection] || 60000;
    const tick = async () => {
      clearTimeout(timer);
      if (stop || busy) return;
      if (typeof document !== "undefined" && document.hidden) { timer = setTimeout(tick, gap); return; }
      busy = true;
      try {
        const s = await getDoc(ref);
        if (!stop) {
          const sig = (s.exists() ? "1" : "0") + (s.metadata.fromCache ? "c" : "s") + JSON.stringify(s._raw === undefined ? null : s._raw);
          if (sig !== last) { last = sig; try { next(s); } catch (e) { console.error(e); } }
        }
      } catch (e) { if (!stop && errCb && e.code === "permission-denied") { try { errCb(e); } catch (x) {} } }
      busy = false;
      if (!stop) timer = setTimeout(tick, gap);
    };
    const onVis = () => { if (typeof document !== "undefined" && !document.hidden) tick(); };
    if (typeof document !== "undefined") document.addEventListener("visibilitychange", onVis);
    tick();
    return () => { stop = true; clearTimeout(timer); if (typeof document !== "undefined") document.removeEventListener("visibilitychange", onVis); };
  }

  return { db, doc, collection, getDoc, getDocs, setDoc, updateDoc, deleteDoc, onSnapshot, serverTimestamp,
           enableIndexedDbPersistence: () => Promise.resolve() };
}
