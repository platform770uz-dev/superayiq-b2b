// b2b-bot — SUPER AYIQ B2B: the Telegram bot and the Mini App API of the driver-managers ("haydovchi-menejer").
// Contract: docs/API.md v1 + blogger ads + «Savat» basket (API §15, 2026-12-02, private). Schema:
// supabase/migrations/20261202000000_b2b_init.sql, 20261202120000_b2b_ads.sql (ad_last_at, ads, b2b_list_businesses with
// p_ad_days) and 20261202150000_b2b_basket.sql (b2b_managers.can_plan, b2b_basket).
//
// Doors (one function, verify_jwt = false):
//   OPTIONS *               CORS preflight for the Mini App origins.
//   POST …/api/<action>     the Mini App: header x-telegram-init-data (Telegram.WebApp.initData, signed with
//                           B2B_BOT_TOKEN); only an owner (tg_chatlar) or a manager the owner approved (b2b_managers 'faol').
//   POST (bare URL)         the Telegram webhook: X-Telegram-Bot-Api-Secret-Token = sha256("b2b-bot-webhook:" + token).
//   POST ?setup=1|0|info    webhook + commands + menu button + descriptions / delete the webhook / status only.
//   POST ?tick=1            pg_cron every 10 minutes: meeting reminders, morning digest, the owner's evening digest.
// ?setup and ?tick need x-crm-secret = crm_maxfiy.tg_ichki. With that secret ("internal") the API also takes the self-test
// headers x-selftest-as: <telegram id>, x-selftest-role: owner|manager and x-selftest-dry: 1 (nothing is written or
// sent; the response lists it in `out`).
// Secrets come only from the environment: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, B2B_BOT_TOKEN.
// PostgREST filters only ever get validated ids, enum codes and normalised phones; free text (the search) goes to the
// SQL function b2b_list_businesses as a parameter.
import { createClient } from "npm:@supabase/supabase-js@2";
import { AsyncLocalStorage } from "node:async_hooks";

const SUPA_URL = Deno.env.get("SUPABASE_URL") ?? "";
const FN_URL = `${SUPA_URL}/functions/v1/b2b-bot`;
const APP_URL = "https://platform770uz-dev.github.io/superayiq-b2b/";
const ORIGINS = new Set(["https://platform770uz-dev.github.io", "http://127.0.0.1:8791", "http://localhost:8791"]);
// Read on every call: the owner adds the token later, and the API self-tests work without it.
const botToken = () => (Deno.env.get("B2B_BOT_TOKEN") ?? "").trim();
const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const TZ_MS = 5 * HOUR; // Asia/Tashkent, UTC+5 all year
const INIT_MAX_AGE_S = 86400; // initData older than 24 h is refused
const MAX_BODY = 20000;
const MAX_ID = Number.MAX_SAFE_INTEGER;
const MAX_MONEY = 10_000_000_000;

// The first REST calls of a freshly started instance are sometimes refused with 401 (PGRST303). A refused call never
// ran, so one retry is safe for reads and writes alike (as in operator-api).
const retry401: typeof fetch = async (input, init) => {
  const r = await fetch(input, init);
  if (r.status !== 401) return r;
  await r.body?.cancel();
  await new Promise((ok) => setTimeout(ok, 400));
  return await fetch(input, init);
};
const db = createClient(SUPA_URL, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "", {
  auth: { persistSession: false, autoRefreshToken: false },
  global: { fetch: retry401 },
});

type Row = Record<string, any>;
type Role = "owner" | "manager";
type Lang = "uz" | "ru";
type Me = { id: number; role: Role; row: Row | null; tg: Row | null };
class HttpError extends Error {
  constructor(public status: number, public code: string, public extra: Row = {}) {
    super(code);
  }
}
const bad = (field: string): never => {
  throw new HttpError(400, "bad_request", { field });
};
// One request = one context: a dry self-test collects here what it would write or send.
type Ctx = { out: Row[] | null; internal: boolean };
const store = new AsyncLocalStorage<Ctx>();
const dryOut = (): Row[] | null => store.getStore()?.out ?? null;
const isDry = () => dryOut() !== null;

// ---------- enums and labels (CONTEXT §7, §10) ----------
const CATEGORY: Record<string, { uz: string; ru: string; emoji: string }> = {
  kafe: { uz: "Kafe va restoranlar", ru: "Кафе и рестораны", emoji: "🍽" },
  shirinlik: { uz: "Shirinlik va nonvoyxona", ru: "Сладости и пекарни", emoji: "🍰" },
  bolalar: { uz: "Bolalar uchun", ru: "Для детей", emoji: "🧸" },
  talim: { uz: "O'quv markazlari", ru: "Учебные центры", emoji: "🎓" },
  gozallik: { uz: "Go'zallik va sartaroshxona", ru: "Красота и барбершопы", emoji: "💇" },
  kiyim: { uz: "Kiyim va poyabzal", ru: "Одежда и обувь", emoji: "👗" },
  sport: { uz: "Sport va fitnes", ru: "Спорт и фитнес", emoji: "🏋" },
  tibbiyot: { uz: "Klinika va stomatologiya", ru: "Клиники и стоматология", emoji: "🦷" },
  dorixona: { uz: "Dorixona", ru: "Аптеки", emoji: "💊" },
  avto: { uz: "Avto xizmat", ru: "Автосервис", emoji: "🚗" },
  elektronika: { uz: "Telefon va elektronika", ru: "Телефоны и электроника", emoji: "📱" },
  mebel: { uz: "Mebel va uy jihozlari", ru: "Мебель и товары для дома", emoji: "🛋" },
  qurilish: { uz: "Qurilish mollari", ru: "Стройматериалы", emoji: "🧱" },
  oziq: { uz: "Oziq-ovqat do'konlari", ru: "Продуктовые магазины", emoji: "🛒" },
  toy: { uz: "To'yxona va tadbirlar", ru: "Тойханы и мероприятия", emoji: "💍" },
  mehmonxona: { uz: "Mehmonxona", ru: "Гостиницы", emoji: "🏨" },
  xizmat: { uz: "Boshqa xizmatlar", ru: "Другие услуги", emoji: "🛠" },
  boshqa: { uz: "Boshqa", ru: "Другое", emoji: "📍" },
};
const CATS = Object.keys(CATEGORY);
const BIZ_STATUS = ["yangi", "rejada", "boglanildi", "uchrashuv", "muzokara", "mijoz", "rad", "yopiq"];
const ACTIVE_STATUSES = ["yangi", "rejada", "boglanildi", "uchrashuv", "muzokara"]; // not mijoz / rad / yopiq
const DEAL_STAGES = ["yangi", "taklif", "kelishildi", "tolandi", "yoqotildi"];
const OPEN_STAGES = ["yangi", "taklif", "kelishildi"];
const MEETING_STATUS = ["rejada", "otkazildi", "kochirildi", "bekor"];
const USER_KINDS = ["tashrif", "qongiroq", "izoh"];
const OUTCOMES = ["qiziqdi", "keyinroq", "rad", "egasi_yoq", "yopiq"];
const MGR_STATUS = ["kutilmoqda", "faol", "bloklangan"];
const GEO_PRECISION = ["exact", "street", "district", "city"];
const SORTS = ["priority", "fresh", "near", "recent_activity"];
const DISTRICTS = ["Farg'ona shahri", "Marg'ilon shahri", "Quvasoy shahri", "Farg'ona tumani", "Toshloq tumani", "Qo'shtepa tumani",
  "Oltiariq tumani", "Yozyovon tumani", "Uchko'prik tumani", "Quva tumani", "Buvayda tumani", "Rishton tumani"];
const MEETING_LABEL: Record<string, { uz: string; ru: string }> = {
  rejada: { uz: "Rejada", ru: "Запланирована" }, otkazildi: { uz: "O'tkazildi", ru: "Проведена" },
  kochirildi: { uz: "Ko'chirildi", ru: "Перенесена" }, bekor: { uz: "Bekor qilindi", ru: "Отменена" },
};
const MGR_LABEL: Record<string, { uz: string; ru: string }> = {
  kutilmoqda: { uz: "Kutilmoqda", ru: "Ожидает" }, faol: { uz: "Faol", ru: "Активен" }, bloklangan: { uz: "Bloklangan", ru: "Заблокирован" },
};
const MONTHS_UZ = "yanvar fevral mart aprel may iyun iyul avgust sentabr oktabr noyabr dekabr".split(" ");
const MONTHS_RU = "января февраля марта апреля мая июня июля августа сентября октября ноября декабря".split(" ");

// ---------- small helpers ----------
const enc = new TextEncoder();
const now = () => Date.now();
const iso = (ms: number) => new Date(ms).toISOString();
const pad = (n: number) => String(n).padStart(2, "0");
const local = (ms: number) => new Date(ms + TZ_MS); // read with getUTC*: the Tashkent wall clock
const tday = (ms: number) => local(ms).toISOString().slice(0, 10);
const dayStart = (date: string) => Date.parse(`${date}T00:00:00Z`) - TZ_MS; // a Tashkent day → UTC ms of its 00:00
const daysBetween = (later: string, earlier: string) => Math.round((Date.parse(`${later}T00:00:00Z`) - Date.parse(`${earlier}T00:00:00Z`)) / DAY);
const hhmm = (ms: number) => { const d = local(ms); return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`; };
const ddmmhhmm = (ms: number) => { const d = local(ms); return `${pad(d.getUTCDate())}.${pad(d.getUTCMonth() + 1)} ${hhmm(ms)}`; };
const dayMonth = (ms: number, lang: Lang) => {
  const d = local(ms);
  return lang === "ru" ? `${d.getUTCDate()} ${MONTHS_RU[d.getUTCMonth()]}` : `${d.getUTCDate()}-${MONTHS_UZ[d.getUTCMonth()]}`;
};
const esc = (v: unknown) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const som = (n: unknown) => String(Math.round(Math.abs(Number(n) || 0))).replace(/\B(?=(\d{3})+(?!\d))/g, " "); // 1500000 → «1 500 000»
const pctText = (v: unknown) => String(Number(v ?? 0)); // 15, 17.5 — no trailing zeros
const has = (o: Row, k: string) => Object.prototype.hasOwnProperty.call(o, k) && o[k] !== undefined;
const numOrNull = (v: unknown) => (v === null || v === undefined || v === "" ? null : Number(v));
const uniqIds = (list: unknown[]): number[] =>
  [...new Set(list.filter((x) => x !== null && x !== undefined && x !== "").map(Number).filter((x) => Number.isSafeInteger(x)))];
const clean = (v: unknown) => String(v ?? "").replace(/\s+/g, " ").trim();
const displayName = (r: Row | null | undefined, id?: unknown): string =>
  !r ? `ID ${id}` : clean(r.name) || (clean(r.username) ? `@${clean(r.username)}` : `ID ${r.tg_id ?? id}`);
const tgName = (u: Row | null | undefined) => clean([u?.first_name, u?.last_name].filter(Boolean).join(" ")).slice(0, 80);
const tgLang = (u: Row | null | undefined): Lang => (String(u?.language_code ?? "").toLowerCase().startsWith("ru") ? "ru" : "uz");
const rowLang = (r: Row | null | undefined): Lang => (r?.lang === "ru" ? "ru" : "uz");
const L = (pair: { uz: string; ru: string }, lang: Lang) => pair[lang];
// Rounded half up, as Postgres round() for positive numbers; pct has at most 2 decimals.
const commissionOf = (amount: unknown, pct: unknown) => Math.floor(((Number(amount) || 0) * Math.round((Number(pct) || 0) * 100)) / 10000 + 0.5);
function distM(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000, rad = Math.PI / 180;
  const a = Math.sin(((lat2 - lat1) * rad) / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(((lon2 - lon1) * rad) / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.min(1, Math.sqrt(a))));
}
// Telegram takes at most 4096 characters: keep whole lines (never a cut HTML tag) within a budget, then "…".
function fitLines(lines: string[], budget: number): string[] {
  const out: string[] = [];
  let used = 0;
  for (const l of lines) {
    if (used + l.length + 1 > budget) {
      out.push("…");
      break;
    }
    out.push(l);
    used += l.length + 1;
  }
  return out;
}
const routeLink = (lat: unknown, lon: unknown) => `https://yandex.uz/maps/?rtext=~${lat},${lon}&rtt=auto`;
const appLink = (query = "") => (query ? `${APP_URL}?${query}` : APP_URL);
async function hmac(key: Uint8Array, data: Uint8Array) {
  const k = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", k, data));
}
const hex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
const sha256Hex = async (s: string) => hex(new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(s))));
function constEq(a: string, b: string) {
  const x = enc.encode(a), y = enc.encode(b);
  let d = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) d |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return d === 0;
}

// ---------- HTTP ----------
const preflight = (origin: string): Record<string, string> => ({
  "Access-Control-Allow-Origin": origin, "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "content-type, x-telegram-init-data", "Access-Control-Max-Age": "86400", "Vary": "Origin",
});
const cors = (origin: string): Record<string, string> =>
  ORIGINS.has(origin) ? { "Access-Control-Allow-Origin": origin, "Vary": "Origin" } : { "Vary": "Origin" };
const json = (body: Row, status = 200, origin = "") =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...cors(origin) } });

// The secret is cached only once read; a failed read is retried on the next call.
let internalSecret = "";
async function isInternal(req: Request) {
  const got = req.headers.get("x-crm-secret") ?? "";
  if (!got) return false;
  if (!internalSecret) {
    const { data, error } = await db.from("crm_maxfiy").select("qiymat").eq("kalit", "tg_ichki").maybeSingle();
    if (error) console.error("internal secret read failed", error.code);
    internalSecret = String(data?.qiymat ?? "");
  }
  return !!internalSecret && constEq(got, internalSecret);
}

// ---------- database helpers (every write goes through here: a dry self-test only records it) ----------
class DbError extends Error {
  constructor(public code: string, message: string) {
    super(message);
  }
}
const dbErr = (what: string, e: Row) => new DbError(String(e?.code ?? "?"), `db ${what}: ${e?.code ?? "?"} ${String(e?.message ?? "").slice(0, 160)}`);
function must<T = any>(r: Row, what: string): T {
  if (r.error) throw dbErr(what, r.error);
  return r.data as T;
}
async function one(table: string, col: string, val: unknown): Promise<Row | null> {
  return must(await db.from(table).select("*").eq(col, val).maybeSingle(), table);
}
const mgrRow = (id: number) => one("b2b_managers", "tg_id", id);
const counter = (table: string) => db.from(table).select("*", { count: "exact", head: true });
async function countOf(q: PromiseLike<Row>, what: string): Promise<number> {
  const r: Row = await q;
  if (r.error) throw dbErr(what, r.error);
  return Number(r.count ?? 0);
}
// PostgREST returns at most 1000 rows a call: read a list page by page.
async function pages(make: (from: number, to: number) => PromiseLike<Row>, what: string, max = 20000): Promise<Row[]> {
  const out: Row[] = [];
  for (let from = 0; from < max; from += 1000) {
    const r: Row = await make(from, from + 999);
    if (r.error) throw dbErr(what, r.error);
    const data = (r.data ?? []) as Row[];
    out.push(...data);
    if (data.length < 1000) break;
  }
  return out;
}
async function insertRow(table: string, values: Row): Promise<Row> {
  const out = dryOut();
  if (out) {
    out.push({ method: "db", op: "insert", table, values });
    const t = iso(now());
    return { id: 0, created_at: t, updated_at: t, ...values };
  }
  return must(await db.from(table).insert(values).select("*").single(), `insert ${table}`);
}
// Returns the updated rows (a dry run returns []). A null in `match` means "is null".
async function updateRows(table: string, values: Row, match: Row): Promise<Row[]> {
  const out = dryOut();
  if (out) {
    out.push({ method: "db", op: "update", table, values, match });
    return [];
  }
  let q: any = db.from(table).update(values);
  for (const [k, v] of Object.entries(match)) q = v === null ? q.is(k, null) : q.eq(k, v);
  return must(await q.select("*"), `update ${table}`) ?? [];
}
// A conditional write (the condition is part of the UPDATE): 0 rows updated = someone changed the row in between.
// Skipped in a dry run, where nothing is updated.
async function updateIf(table: string, values: Row, match: Row, conflict: HttpError): Promise<void> {
  const rows = await updateRows(table, values, match);
  if (!isDry() && !rows.length) throw conflict;
}
async function upsertRow(table: string, values: Row, onConflict: string): Promise<void> {
  const out = dryOut();
  if (out) {
    out.push({ method: "db", op: "upsert", table, values });
    return;
  }
  must(await db.from(table).upsert(values, { onConflict }), `upsert ${table}`);
}
async function rpcRead(fn: string, args: Row): Promise<any> {
  return must(await db.rpc(fn, args), fn);
}

// ---------- settings (b2b_settings; a missing or malformed key falls back to the default, API §12) ----------
type Digest = { morning: string; evening: string; days: number[]; enabled: boolean };
type Settings = { default_commission_pct: number; packages: Row[]; digest: Digest; reminder_minutes: number; claim_limit: number; center: { lat: number; lon: number } };
const DEFAULT_SETTINGS: Settings = {
  default_commission_pct: 15, packages: [], digest: { morning: "08:30", evening: "20:00", days: [1, 2, 3, 4, 5, 6], enabled: true },
  reminder_minutes: 60, claim_limit: 30, center: { lat: 40.3842, lon: 71.7843 },
};
const HHMM_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const inFergana = (lat: number, lon: number) => lat >= 39.5 && lat <= 41.5 && lon >= 70 && lon <= 73.5;
const twoDecimals = (n: number) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-6;
const intIn = (x: unknown, lo: number, hi: number) => typeof x === "number" && Number.isInteger(x) && x >= lo && x <= hi;
function settingsFrom(rows: Row[]): Settings {
  const v: Row = {};
  for (const r of rows) v[r.key] = r.value;
  const d = DEFAULT_SETTINGS;
  const dg: Row = v.digest && typeof v.digest === "object" && !Array.isArray(v.digest) ? v.digest : {};
  const days = Array.isArray(dg.days) ? [...new Set<number>(dg.days.filter((x: unknown) => intIn(x, 1, 7)))].sort((a, b) => a - b) : [];
  const pct = v.default_commission_pct;
  return {
    default_commission_pct: typeof pct === "number" && pct >= 0 && pct <= 50 ? pct : d.default_commission_pct,
    packages: Array.isArray(v.packages)
      ? v.packages.filter((p: Row) => p && typeof p === "object" && typeof p.name === "string")
        .map((p: Row) => ({ id: String(p.id ?? ""), name: p.name, price: typeof p.price === "number" ? p.price : null }))
      : [],
    digest: {
      morning: typeof dg.morning === "string" && HHMM_RE.test(dg.morning) ? dg.morning : d.digest.morning,
      evening: typeof dg.evening === "string" && HHMM_RE.test(dg.evening) ? dg.evening : d.digest.evening,
      days: days.length ? days : [...d.digest.days],
      enabled: typeof dg.enabled === "boolean" ? dg.enabled : d.digest.enabled,
    },
    reminder_minutes: intIn(v.reminder_minutes, 10, 240) ? v.reminder_minutes : d.reminder_minutes,
    claim_limit: intIn(v.claim_limit, 1, 500) ? v.claim_limit : d.claim_limit,
    center: v.center && typeof v.center.lat === "number" && typeof v.center.lon === "number" && inFergana(v.center.lat, v.center.lon)
      ? { lat: v.center.lat, lon: v.center.lon } : { ...d.center },
  };
}
async function loadSettings(): Promise<Settings> {
  return settingsFrom(must(await db.from("b2b_settings").select("key,value"), "settings") ?? []);
}
const settingsView = (s: Settings) => ({
  default_commission_pct: s.default_commission_pct, packages: s.packages, digest: s.digest,
  reminder_minutes: s.reminder_minutes, claim_limit: s.claim_limit, center: s.center,
});

// ---------- input validation (API §5) ----------
const MULTILINE_MAX_LINES = 20;
function str(v: unknown, field: string, max: number, opt: { min?: number; multiline?: boolean } = {}): string | null {
  if (v === null || v === undefined) return null;
  if (typeof v !== "string") return bad(field);
  let s: string;
  if (opt.multiline) {
    s = v.replace(/\r\n?/g, "\n").split("\n").map((l) => l.replace(/[^\S\n]+/g, " ").trim()).join("\n")
      .replace(/\n{3,}/g, "\n\n").replace(/^\n+|\n+$/g, "");
    const lines = s.split("\n");
    if (lines.length > MULTILINE_MAX_LINES) s = [...lines.slice(0, MULTILINE_MAX_LINES - 1), lines.slice(MULTILINE_MAX_LINES - 1).join(" ")].join("\n");
  } else s = v.replace(/\s+/g, " ").trim();
  if (!s) return null;
  const n = [...s].length;
  if (n > max || (opt.min !== undefined && n < opt.min)) return bad(field);
  return s;
}
function int(v: unknown, field: string, lo: number, hi: number): number {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v.trim()) : NaN;
  if (!Number.isInteger(n) || n < lo || n > hi) return bad(field);
  return n;
}
function clampInt(v: unknown, field: string, lo: number, hi: number, def: number): number {
  if (v === null || v === undefined) return def;
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v.trim()) : NaN;
  if (!Number.isFinite(n)) return bad(field);
  return Math.min(hi, Math.max(lo, Math.trunc(n)));
}
function num(v: unknown, field: string, lo: number, hi: number): number {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v.trim()) : NaN;
  if (!Number.isFinite(n) || n < lo || n > hi) return bad(field);
  return n;
}
const bool = (v: unknown) => v === true;
function list(v: unknown, field: string): string[] | null {
  if (v === null || v === undefined) return null;
  const a = typeof v === "string" ? [v] : Array.isArray(v) ? v : bad(field);
  const out: string[] = [];
  for (const x of a) {
    if (typeof x !== "string") return bad(field);
    const s = x.replace(/\s+/g, " ").trim();
    if (s && !out.includes(s)) out.push(s);
  }
  if (out.length > 30) return bad(field);
  return out;
}
function enumList(v: unknown, field: string, allowed: string[]): string[] | null {
  const a = list(v, field);
  if (a) for (const x of a) if (!allowed.includes(x)) return bad(field);
  return a && a.length ? a : null;
}
function enumOne(v: unknown, field: string, allowed: string[]): string {
  if (typeof v !== "string" || !allowed.includes(v)) return bad(field);
  return v;
}
// A list of ids, 1..max after dropping duplicates (a single id counts as a one-element list, API §5).
function idList(v: unknown, field: string, max: number): number[] {
  const a = Array.isArray(v) ? v : v === null || v === undefined ? [] : [v];
  const out = new Set<number>();
  for (const x of a) {
    out.add(int(x, field, 1, MAX_ID));
    if (out.size > max) return bad(field);
  }
  if (!out.size) return bad(field);
  return [...out];
}
function phoneOf(v: unknown, field: string): string | null {
  if (v === null || v === undefined) return null;
  if (typeof v !== "string" && typeof v !== "number") return bad(field);
  const s = String(v).trim();
  if (!s) return null;
  const d = s.replace(/\D/g, "");
  if (d.length === 9) return `+998${d}`;
  if (d.length === 12 && d.startsWith("998")) return `+${d}`;
  return bad(field);
}
function instagramOf(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  if (typeof v !== "string") return bad("instagram");
  const s = v.trim().replace(/^@+/, "").replace(/^https?:\/\//i, "").replace(/^www\./i, "").replace(/^instagram\.com\//i, "")
    .replace(/[?#].*$/, "").replace(/\/+$/, "").replace(/^@+/, "");
  if (!s) return null;
  if (!/^[A-Za-z0-9._]{1,30}$/.test(s)) return bad("instagram");
  return s;
}
function telegramOf(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  if (typeof v !== "string") return bad("telegram");
  const s = v.trim().replace(/^https?:\/\//i, "").replace(/^@+/, "");
  if (!s) return null;
  if (s.length > 100 || /\s/.test(s)) return bad("telegram");
  return s;
}
function websiteOf(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  if (typeof v !== "string") return bad("website");
  let s = v.trim();
  if (!s) return null;
  const scheme = /^([a-z][a-z0-9+.-]*):\/\//i.exec(s);
  if (scheme && !/^https?$/i.test(scheme[1])) return bad("website");
  if (!scheme) s = `https://${s}`;
  if (s.length > 200 || /\s/.test(s)) return bad("website");
  return s;
}
function districtOf(v: unknown): string | null {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v !== "string" || !DISTRICTS.includes(v)) return bad("district");
  return v;
}
// A lat/lon pair: undefined = both absent, null = both null, else the validated numbers.
function pairOf(b: Row, box: "fergana" | "global"): { lat: number; lon: number } | null | undefined {
  const hl = has(b, "lat"), ho = has(b, "lon");
  if (!hl && !ho) return undefined;
  if (!hl) return bad("lat");
  if (!ho) return bad("lon");
  if (b.lat === null && b.lon === null) return null;
  if (b.lat === null) return bad("lat");
  if (b.lon === null) return bad("lon");
  const lat = box === "fergana" ? num(b.lat, "lat", 39.5, 41.5) : num(b.lat, "lat", -90, 90);
  const lon = box === "fergana" ? num(b.lon, "lon", 70, 73.5) : num(b.lon, "lon", -180, 180);
  return { lat, lon };
}
const TS_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2})$/i;
function tsOf(v: unknown, field: string): number {
  if (typeof v !== "string" || !TS_RE.test(v.trim())) return bad(field);
  const ms = Date.parse(v.trim());
  if (!Number.isFinite(ms)) return bad(field);
  return ms;
}
function dateOf(v: unknown, field: string): string {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return bad(field);
  const ms = Date.parse(`${v}T00:00:00Z`);
  if (!Number.isFinite(ms) || new Date(ms).toISOString().slice(0, 10) !== v) return bad(field);
  return v;
}

// ---------- who is asking (API §4) ----------
async function verifyInit(initData: string): Promise<Row | null> {
  const token = botToken();
  if (!token || !initData || initData.length > 8192) return null;
  const params = new URLSearchParams(initData);
  const hash = params.get("hash") ?? "";
  if (!/^[0-9a-f]{64}$/.test(hash)) return null;
  const pairs: [string, string][] = [];
  params.forEach((v, k) => { if (k !== "hash") pairs.push([k, v]); });
  pairs.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const secret = await hmac(enc.encode("WebAppData"), enc.encode(token));
  const sign = async (skip: string[]) =>
    hex(await hmac(secret, enc.encode(pairs.filter((p) => !skip.includes(p[0])).map((p) => `${p[0]}=${p[1]}`).join("\n"))));
  if (!constEq(await sign([]), hash) && !constEq(await sign(["signature"]), hash)) return null;
  const authDate = Number(params.get("auth_date"));
  if (!Number.isFinite(authDate) || now() / 1000 - authDate > INIT_MAX_AGE_S) return null;
  try {
    const user = JSON.parse(params.get("user") ?? "null");
    return user && typeof user === "object" && Number.isSafeInteger(Number(user.id)) && Number(user.id) > 0 ? user : null;
  } catch {
    return null;
  }
}
// An owner of public.tg_chatlar (read-only use of that table).
async function staffOwner(id: number): Promise<Row | null> {
  const rows: Row[] = must(await db.from("tg_chatlar").select("chat_id,ism,username,rol,tasdiqlangan,bloklangan").eq("chat_id", id).limit(5), "tg_chatlar") ?? [];
  return rows.find((r) => r.rol === "owner" && r.tasdiqlangan === true && !r.bloklangan) ?? null;
}
async function ownerIds(): Promise<number[]> {
  const rows: Row[] = must(await db.from("tg_chatlar").select("chat_id,rol,tasdiqlangan,bloklangan").eq("rol", "owner").eq("tasdiqlangan", true), "tg_chatlar") ?? [];
  return uniqIds(rows.filter((r) => !r.bloklangan).map((r) => r.chat_id));
}
// The owner gets a b2b_managers row (role 'owner', status 'faol') so he can own meetings and deals and has a language.
// Skipped in dry mode.
async function ensureOwnerRow(id: number, user: Row | null, staff: Row, row: Row | null): Promise<Row | null> {
  if (isDry()) return row;
  if (!row) {
    const s = await loadSettings();
    const values = {
      tg_id: id, name: tgName(user) || clean(staff.ism).slice(0, 80) || null, username: user?.username ?? staff.username ?? null,
      role: "owner", status: "faol", lang: tgLang(user), commission_pct: s.default_commission_pct, approved_at: iso(now()),
    };
    must(await db.from("b2b_managers").upsert(values, { onConflict: "tg_id", ignoreDuplicates: true }), "owner row");
  } else if (row.role !== "owner" || row.status !== "faol") {
    must(await db.from("b2b_managers").update({ role: "owner", status: "faol" }).eq("tg_id", id), "owner row");
  } else return row;
  return await mgrRow(id);
}
// A row with role 'owner' whose user is no longer an owner of tg_chatlar (removed, demoted or blocked there): owner
// rights come only from tg_chatlar, so the row becomes a manager row waiting for approval again (a blocked one stays
// blocked). API §4.2.
async function demoteStaleOwner(id: number, row: Row): Promise<Row> {
  const patch = { role: "manager", status: row.status === "bloklangan" ? "bloklangan" : "kutilmoqda" };
  await updateRows("b2b_managers", patch, { tg_id: id });
  return { ...row, ...patch };
}
async function resolveMe(id: number, user: Row | null, forced: Role | null): Promise<Me> {
  if (forced) return { id, role: forced, row: await mgrRow(id), tg: user };
  const [staff, found] = await Promise.all([staffOwner(id), mgrRow(id)]);
  if (staff) return { id, role: "owner", row: await ensureOwnerRow(id, user, staff, found), tg: user };
  if (!found) throw new HttpError(403, "not_approved", { status: "none" });
  const row = found.role === "owner" ? await demoteStaleOwner(id, found) : found;
  if (row.status === "bloklangan") throw new HttpError(403, "blocked");
  if (row.status !== "faol") throw new HttpError(403, "not_approved", { status: "kutilmoqda" });
  return { id, role: "manager", row, tg: user };
}
const isOwner = (me: Me) => me.role === "owner";
// A planner may fill drivers' baskets (API §15): the owner, or a faol manager the owner gave the operator right can_plan.
// Everywhere else an operator keeps the manager visibility of §4.2.
const isPlanner = (me: Me) => isOwner(me) || (!!me.row && me.row.status === "faol" && me.row.can_plan === true);
const meName = (me: Me) => (me.row ? displayName(me.row) : tgName(me.tg) || `ID ${me.id}`);

// ---------- objects (API §6) ----------
async function namesOf(ids: unknown[]): Promise<Map<number, string>> {
  const want = uniqIds(ids);
  const m = new Map<number, string>();
  if (!want.length) return m;
  const rows: Row[] = must(await db.from("b2b_managers").select("tg_id,name,username").in("tg_id", want), "names") ?? [];
  for (const r of rows) m.set(Number(r.tg_id), displayName(r));
  for (const id of want) if (!m.has(id)) m.set(id, `ID ${id}`);
  return m;
}
const nameIn = (names: Map<number, string>, id: unknown) => (id === null || id === undefined ? null : names.get(Number(id)) ?? `ID ${id}`);
// Blogger ads (API §6 Ad): the stored array (newest first, at most 10, written by the import) with a fixed key set,
// sorted by date again so "newest" holds even for a hand-edited row. List items carry only the newest LIST_ADS.
const LIST_ADS = 2;
const strOrNull = (v: unknown) => (typeof v === "string" ? v : null);
function adsOut(v: unknown, max = Infinity): Row[] {
  if (!Array.isArray(v)) return [];
  return v.filter((a) => a && typeof a === "object" && !Array.isArray(a))
    .map((a: Row) => ({
      blogger: strOrNull(a.blogger), blogger_name: strOrNull(a.blogger_name),
      followers: typeof a.followers === "number" && Number.isFinite(a.followers) ? a.followers : null,
      url: strOrNull(a.url), date: strOrNull(a.date), kind: strOrNull(a.kind),
    }))
    .sort((a, b) => (a.date === b.date ? 0 : a.date === null ? 1 : b.date === null ? -1 : a.date < b.date ? 1 : -1))
    .slice(0, max);
}
function bizOut(r: Row, assignedName: string | null, distance: unknown, adsMax = Infinity): Row {
  return {
    id: Number(r.id), name: r.name, category: r.category, subcategory: r.subcategory ?? null, address: r.address ?? null,
    landmark: r.landmark ?? null, district: r.district ?? null, lat: numOrNull(r.lat), lon: numOrNull(r.lon),
    geo_precision: r.geo_precision ?? "exact", phone: r.phone ?? null, phone2: r.phone2 ?? null, instagram: r.instagram ?? null,
    telegram: r.telegram ?? null, website: r.website ?? null, opening_hours: r.opening_hours ?? null, source: r.source,
    source_ref: r.source_ref ?? null, source_url: r.source_url ?? null, fresh_at: r.fresh_at ?? null, fresh_basis: r.fresh_basis ?? "unknown",
    signals: Array.isArray(r.signals) ? r.signals : [], is_chain: r.is_chain === true, score: Number(r.score) || 0,
    score_reasons: Array.isArray(r.score_reasons) ? r.score_reasons.map(String) : [], confidence: r.confidence ?? "medium",
    evidence: r.evidence ?? null, status: r.status, assigned_to: numOrNull(r.assigned_to),
    assigned_name: r.assigned_to === null || r.assigned_to === undefined ? null : assignedName ?? `ID ${r.assigned_to}`,
    assigned_at: r.assigned_at ?? null, added_by: numOrNull(r.added_by), notes: r.notes ?? null,
    last_activity_at: r.last_activity_at ?? null, created_at: r.created_at ?? null, updated_at: r.updated_at ?? null,
    ad_last_at: r.ad_last_at ?? null, ads: adsOut(r.ads, adsMax),
    distance_m: distance === null || distance === undefined ? null : Math.round(Number(distance)),
  };
}
function briefOut(b: Row | null | undefined, id: unknown): Row {
  if (!b) return { id: Number(id), name: `#${id}`, category: "boshqa", district: null, address: null, landmark: null, lat: null, lon: null, phone: null, status: "yangi" };
  return {
    id: Number(b.id), name: b.name, category: b.category, district: b.district ?? null, address: b.address ?? null,
    landmark: b.landmark ?? null, lat: numOrNull(b.lat), lon: numOrNull(b.lon), phone: b.phone ?? null, status: b.status,
  };
}
const actOut = (r: Row, names: Map<number, string>): Row => ({
  id: Number(r.id), business_id: Number(r.business_id), manager_id: numOrNull(r.manager_id), manager_name: nameIn(names, r.manager_id),
  kind: r.kind, outcome: r.outcome ?? null, text: r.text ?? null, lat: numOrNull(r.lat), lon: numOrNull(r.lon),
  meta: r.meta && typeof r.meta === "object" ? r.meta : {}, created_at: r.created_at ?? null,
});
// What a manager sees of other people (API §6): no other manager's visit coordinates or Telegram ids. Notes, outcomes
// and names stay shared (decision 3). The owner sees everything.
function actFor(me: Me, a: Row): Row {
  if (isOwner(me)) return a;
  const o: Row = { ...a };
  if (o.manager_id !== me.id) {
    o.manager_id = null;
    o.lat = null;
    o.lon = null;
  }
  if (o.kind === "tayinlandi") {
    const { from: _from, to: _to, ...names } = o.meta ?? {};
    o.meta = names;
  }
  return o;
}
function bizFor(me: Me, b: Row): Row {
  if (!isOwner(me) && b.added_by !== null && b.added_by !== me.id) b.added_by = null;
  return b;
}
function meetingOut(r: Row, biz: Row | null | undefined, names: Map<number, string>, nowMs: number): Row {
  const start = Date.parse(r.starts_at), dur = Number(r.duration_min) || 30, end = start + dur * MIN;
  return {
    id: Number(r.id), business_id: Number(r.business_id), business: briefOut(biz, r.business_id), manager_id: Number(r.manager_id),
    manager_name: nameIn(names, r.manager_id), starts_at: r.starts_at, ends_at: iso(end), duration_min: dur, place: r.place ?? null,
    purpose: r.purpose ?? null, status: r.status, result_note: r.result_note ?? null, result_at: r.result_at ?? null,
    next_meeting_id: numOrNull(r.next_meeting_id), needs_result: r.status === "rejada" && end < nowMs, created_by: numOrNull(r.created_by),
    created_at: r.created_at ?? null, updated_at: r.updated_at ?? null,
  };
}
function dealOut(r: Row, biz: Row | null | undefined, names: Map<number, string>): Row {
  const pct = Number(r.commission_pct ?? 0), amount = Number(r.amount) || 0;
  return {
    id: Number(r.id), business_id: Number(r.business_id), business: briefOut(biz, r.business_id), manager_id: Number(r.manager_id),
    manager_name: nameIn(names, r.manager_id), title: r.title, package: r.package ?? null, amount, paid_amount: numOrNull(r.paid_amount),
    stage: r.stage, expected_date: r.expected_date ?? null, commission_pct: pct, commission_expected: commissionOf(amount, pct),
    commission_earned: r.stage === "tolandi" ? commissionOf(r.paid_amount, pct) : 0, note: r.note ?? null, lost_reason: r.lost_reason ?? null,
    paid_at: r.paid_at ?? null, paid_confirmed_by: numOrNull(r.paid_confirmed_by), closed_at: r.closed_at ?? null,
    created_by: numOrNull(r.created_by), created_at: r.created_at ?? null, updated_at: r.updated_at ?? null,
  };
}
const managerOut = (r: Row, role: Role, assigned: number, open: number): Row => ({
  tg_id: Number(r.tg_id), name: r.name ?? null, username: r.username ?? null, phone: r.phone ?? null, role, status: r.status,
  commission_pct: Number(r.commission_pct ?? 15), lang: rowLang(r), last_lat: numOrNull(r.last_lat), last_lon: numOrNull(r.last_lon),
  last_loc_at: r.last_loc_at ?? null, last_seen_at: r.last_seen_at ?? null, created_at: r.created_at ?? null, approved_at: r.approved_at ?? null,
  approved_by: numOrNull(r.approved_by), assigned_count: assigned, open_deals: open,
  can_plan: role === "owner" || r.can_plan === true, // API §15: the operator right (owner rows: always)
});
// The open basket item of a business (API §15, `business` detail).
const basketOut = (r: Row, names: Map<number, string>): Row => ({
  id: Number(r.id), manager_id: Number(r.manager_id), manager_name: nameIn(names, r.manager_id), note: r.note ?? null,
  created_at: r.created_at ?? null, added_by_name: nameIn(names, r.added_by),
});
const BRIEF_COLS = "id,name,category,district,address,landmark,lat,lon,phone,status";
// Businesses and manager names for a list of meetings or deals.
async function refsOf(rows: Row[], known?: Row | null): Promise<{ biz: Map<number, Row>; names: Map<number, string> }> {
  const biz = new Map<number, Row>();
  if (known) biz.set(Number(known.id), known);
  const need = uniqIds(rows.map((r) => r.business_id)).filter((id) => !biz.has(id));
  if (need.length) {
    for (const b of must<Row[]>(await db.from("b2b_businesses").select(BRIEF_COLS).in("id", need), "briefs") ?? []) biz.set(Number(b.id), b);
  }
  return { biz, names: await namesOf(rows.map((r) => r.manager_id)) };
}
async function managerCounts(id: number): Promise<{ assigned: number; open: number }> {
  const [assigned, open] = await Promise.all([
    countOf(counter("b2b_businesses").eq("assigned_to", id), "assigned"),
    countOf(counter("b2b_deals").eq("manager_id", id).in("stage", OPEN_STAGES), "open deals"),
  ]);
  return { assigned, open };
}

// ---------- businesses: visibility and the status rules (API §4.2, §5.2) ----------
const canSee = (me: Me, b: Row) => isOwner(me) || b.assigned_to === null || b.assigned_to === undefined || Number(b.assigned_to) === me.id;
async function getBiz(id: number): Promise<Row> {
  const b = await one("b2b_businesses", "id", id);
  if (!b) throw new HttpError(404, "not_found");
  return b;
}
async function visibleBiz(me: Me, id: number): Promise<Row> {
  const b = await getBiz(id);
  if (!canSee(me, b)) throw new HttpError(403, "not_yours");
  return b;
}
// Writing a business's own data (business_update, business_status) needs it to be the caller's: a manager claims a free
// business first (API §7.8, §7.9), so nobody can hide or rewrite a free lead without holding it.
async function heldBiz(me: Me, id: number): Promise<Row> {
  const b = await visibleBiz(me, id);
  if (!isOwner(me) && Number(b.assigned_to) !== me.id) throw new HttpError(403, "not_yours");
  return b;
}
// `st` is the business row as it will be: every helper below writes and keeps it up to date.
// `cond`: extra columns the row must still have at write time (else 409 taken).
async function patchBiz(st: Row, patch: Row, cond: Row | null = null) {
  if (!Object.keys(patch).length) return;
  if (cond) await updateIf("b2b_businesses", patch, { id: st.id, ...cond }, new HttpError(409, "taken"));
  else await updateRows("b2b_businesses", patch, { id: st.id });
  Object.assign(st, patch);
}
// Changes the status (with `extra` columns in the same update) and logs it as a 'holat' row.
async function setStatus(me: Me, st: Row, to: string, via: string, text: string | null = null, extra: Row = {}) {
  const from = st.status;
  if (from === to) return await patchBiz(st, extra);
  await patchBiz(st, { ...extra, status: to });
  await insertRow("b2b_activity", { business_id: st.id, manager_id: me.id, kind: "holat", text, meta: { from, to, via } });
}
// Assigns a FREE business through b2b_claim_business (atomic; it writes 'tayinlandi' and, for claim/assign, yangi→rejada).
async function claimBiz(st: Row, manager: number, limit: number | null, via: "claim" | "assign" | "auto"): Promise<boolean> {
  const args = { p_business: st.id, p_manager: manager, p_limit: limit, p_via: via };
  let res: Row;
  const out = dryOut();
  if (out) { // the function's own checks, read-only
    if (st.assigned_to !== null && st.assigned_to !== undefined) res = Number(st.assigned_to) === manager ? { ok: true, already: true } : { ok: false, error: "taken" };
    else if (limit !== null && (await countOf(counter("b2b_businesses").eq("assigned_to", manager).in("status", ["yangi", "rejada"]), "held")) >= limit) {
      res = { ok: false, error: "limit", limit };
    } else {
      out.push({ method: "db", op: "rpc", fn: "b2b_claim_business", args });
      res = { ok: true, already: false };
    }
  } else res = must(await db.rpc("b2b_claim_business", args), "claim") ?? {};
  if (!res.ok) {
    if (res.error === "not_found") throw new HttpError(404, "not_found");
    if (res.error === "limit") throw new HttpError(409, "limit", { limit: Number(res.limit ?? limit) });
    throw new HttpError(409, "taken");
  }
  if (res.already) return true;
  st.assigned_to = manager;
  st.assigned_at = iso(now());
  if (via !== "auto" && st.status === "yangi") st.status = "rejada";
  return false;
}
// Re-assigns or frees a business directly (the claim function only takes free ones): 'tayinlandi' + the status rule.
async function moveBiz(me: Me, st: Row, to: number | null, via: "assign" | "release") {
  const from = numOrNull(st.assigned_to);
  const names = await namesOf([from, to]);
  const before = st.status;
  const after = to === null && before === "rejada" ? "yangi" : to !== null && before === "yangi" ? "rejada" : before;
  // only if it still has the assignee read above (a concurrent re-assignment wins: 409 taken)
  await patchBiz(st, { assigned_to: to, assigned_at: to === null ? null : iso(now()), ...(after !== before ? { status: after } : {}) }, { assigned_to: from });
  await insertRow("b2b_activity", {
    business_id: st.id, manager_id: me.id, kind: "tayinlandi",
    meta: { from, to, from_name: nameIn(names, from), to_name: nameIn(names, to), via },
  });
  if (after !== before) await insertRow("b2b_activity", { business_id: st.id, manager_id: me.id, kind: "holat", meta: { from: before, to: after, via } });
}
// The business of a new meeting or deal: free → auto-assigned to that manager; someone else's → 409 taken.
async function takeFor(st: Row, manager: number) {
  if (st.assigned_to === null || st.assigned_to === undefined) await claimBiz(st, manager, null, "auto");
  else if (Number(st.assigned_to) !== manager) throw new HttpError(409, "taken");
}
async function bizResult(me: Me, st: Row): Promise<Row> {
  const row = isDry() ? { ...st, updated_at: iso(now()) } : (await one("b2b_businesses", "id", st.id)) ?? st;
  const names = await namesOf([row.assigned_to]);
  return bizFor(me, bizOut(row, nameIn(names, row.assigned_to), null));
}
// manager_id of meeting_save / deal_save: owner only; a manager may send only his own id.
async function managerParam(me: Me, b: Row): Promise<number | undefined> {
  if (b.manager_id === null || b.manager_id === undefined) return undefined;
  const id = int(b.manager_id, "manager_id", 1, MAX_ID);
  if (!isOwner(me)) {
    if (id !== me.id) throw new HttpError(403, "forbidden");
    return id;
  }
  if (id !== me.id) {
    const r = await mgrRow(id);
    if (!r || r.status !== "faol") return bad("manager_id");
  }
  return id;
}

// ---------- the Mini App API (API §7) ----------
type Action = { owner?: boolean; run: (me: Me, b: Row) => Promise<Row> };
const ACTIONS: Record<string, Action> = {
  me: { run: aMe },
  lang_set: { run: aLangSet },
  location_update: { run: aLocation },
  businesses: { run: aBusinesses },
  map_points: { run: aMapPoints },
  business: { run: aBusiness },
  business_add: { run: aBusinessAdd },
  business_update: { run: aBusinessUpdate },
  business_status: { run: aBusinessStatus },
  business_claim: { run: aBusinessClaim },
  business_release: { run: aBusinessRelease },
  business_assign: { owner: true, run: aBusinessAssign },
  activity_add: { run: aActivityAdd },
  meetings: { run: aMeetings },
  meeting: { run: aMeeting },
  meeting_save: { run: aMeetingSave },
  meeting_result: { run: aMeetingResult },
  deals: { run: aDeals },
  deal: { run: aDeal },
  deal_save: { run: aDealSave },
  deal_paid: { owner: true, run: aDealPaid },
  deal_lost: { run: aDealLost },
  stats: { run: aStats },
  managers: { owner: true, run: aManagers },
  manager_save: { owner: true, run: aManagerSave },
  settings_get: { owner: true, run: aSettingsGet },
  settings_save: { owner: true, run: aSettingsSave },
  // API §15 «Savat»: `owner: true` would mean owner-only, so the planner checks (owner or can_plan) are in the handlers
  basket: { run: aBasket },
  basket_add: { run: aBasketAdd },
  basket_remove: { run: aBasketRemove },
  basket_done: { run: aBasketDone },
};

// The API body is read before authentication, so it is read with a byte cap: a declared Content-Length over the cap is
// refused unread, and a body without one (chunked) is cut off as soon as it passes the cap (API §3, 413 too_large).
async function readBody(req: Request): Promise<string> {
  const declared = Number(req.headers.get("content-length") ?? "");
  if (Number.isFinite(declared) && declared > MAX_BODY) throw new HttpError(413, "too_large");
  if (!req.body) return "";
  const reader = req.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done || !value) break;
    size += value.byteLength;
    if (size > MAX_BODY) {
      await reader.cancel().catch(() => {});
      throw new HttpError(413, "too_large");
    }
    parts.push(value);
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const p of parts) {
    all.set(p, at);
    at += p.byteLength;
  }
  return new TextDecoder().decode(all);
}
async function apiDoor(req: Request, action: string, origin: string, internal: boolean): Promise<Response> {
  if (!internal && !ORIGINS.has(origin)) throw new HttpError(403, "origin");
  const raw = await readBody(req);
  if (enc.encode(raw).length > MAX_BODY) throw new HttpError(413, "too_large"); // backstop
  const asRaw = req.headers.get("x-selftest-as") ?? "";
  const asId = Number(asRaw);
  let me: Me;
  if (internal && asRaw && Number.isSafeInteger(asId) && asId > 0) {
    const forced = req.headers.get("x-selftest-role");
    me = await resolveMe(asId, null, forced === "owner" || forced === "manager" ? forced : null);
  } else {
    if (!botToken()) throw new HttpError(503, "bot_token_missing");
    const user = await verifyInit(req.headers.get("x-telegram-init-data") ?? "");
    if (!user) throw new HttpError(401, "init_data");
    me = await resolveMe(Number(user.id), user, null);
  }
  let body: Row;
  if (!raw.trim()) body = {};
  else {
    try {
      body = JSON.parse(raw);
    } catch {
      throw new HttpError(400, "bad_json");
    }
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new HttpError(400, "bad_json");
  const spec = Object.prototype.hasOwnProperty.call(ACTIONS, action) ? ACTIONS[action] : null;
  if (!spec) throw new HttpError(404, "unknown_action");
  if (spec.owner && !isOwner(me)) throw new HttpError(403, "forbidden");
  const result = await spec.run(me, body);
  const out = dryOut();
  return json({ ok: true, ...result, ...(out ? { out } : {}) }, 200, origin);
}

// 7.1 me
async function needsResultCount(manager: number | null, nowMs: number): Promise<number> {
  const rows = await pages((from, to) => {
    let q: any = db.from("b2b_meetings").select("id,starts_at,duration_min").eq("status", "rejada").lt("starts_at", iso(nowMs));
    if (manager !== null) q = q.eq("manager_id", manager);
    return q.order("id").range(from, to);
  }, "needs_result");
  return rows.filter((r) => Date.parse(r.starts_at) + (Number(r.duration_min) || 30) * MIN < nowMs).length;
}
async function facetsOf(me: Me): Promise<Row> {
  const rows: Row[] = (await rpcRead("b2b_facets", { p_viewer: me.id, p_is_owner: isOwner(me) })) ?? [];
  const pick = (facet: string) => rows.filter((r) => r.facet === facet && r.key !== null && r.key !== undefined)
    .map((r) => ({ key: String(r.key), n: Number(r.n) || 0 }))
    .sort((a, b) => b.n - a.n || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  return { districts: pick("district").map((x) => ({ name: x.key, count: x.n })), categories: pick("category").map((x) => ({ code: x.key, count: x.n })) };
}
async function aMe(me: Me): Promise<Row> {
  const nowMs = now(), nowIso = iso(nowMs), owner = isOwner(me);
  if (me.row) await updateRows("b2b_managers", { last_seen_at: nowIso }, { tg_id: me.id });
  const today = tday(nowMs), from = iso(dayStart(today)), to = iso(dayStart(today) + DAY);
  const scope = (q: any) => (owner ? q : q.eq("manager_id", me.id));
  const [s, mine, myBusinesses, meetingsToday, needs, openDeals, pending, facets, basket] = await Promise.all([
    loadSettings(),
    managerCounts(me.id),
    countOf(counter("b2b_businesses").eq("assigned_to", me.id).in("status", ACTIVE_STATUSES), "my businesses"),
    countOf(scope(counter("b2b_meetings").gte("starts_at", from).lt("starts_at", to).neq("status", "bekor")), "meetings today"),
    needsResultCount(owner ? null : me.id, nowMs),
    countOf(scope(counter("b2b_deals").in("stage", OPEN_STAGES)), "open deals"),
    owner ? countOf(counter("b2b_managers").eq("status", "kutilmoqda"), "pending") : Promise.resolve(0),
    facetsOf(me),
    countOf(counter("b2b_basket").eq("manager_id", me.id).eq("status", "kutilmoqda"), "basket"), // API §15: own open items
  ]);
  // me.can_plan tells the app to show the planner UI (API §15), so it is the caller's resolved right
  const meObj = me.row
    ? { ...managerOut({ ...me.row, last_seen_at: nowIso }, me.role, mine.assigned, mine.open), can_plan: isPlanner(me) }
    : {
      tg_id: me.id, name: "Selftest", username: null, phone: null, role: me.role, status: "faol", commission_pct: s.default_commission_pct,
      lang: "uz", last_lat: null, last_lon: null, last_loc_at: null, last_seen_at: null, created_at: nowIso, approved_at: null,
      approved_by: null, assigned_count: 0, open_deals: 0, can_plan: isPlanner(me),
    };
  return {
    me: meObj,
    settings: { packages: s.packages, claim_limit: s.claim_limit, reminder_minutes: s.reminder_minutes, center: s.center, default_commission_pct: s.default_commission_pct },
    counts: { my_businesses: myBusinesses, meetings_today: meetingsToday, needs_result: needs, open_deals: openDeals, pending_managers: pending, basket },
    facets, server_time: nowIso, today,
  };
}

// 7.2 lang_set, 7.3 location_update
async function aLangSet(me: Me, b: Row): Promise<Row> {
  const lang = enumOne(b.lang, "lang", ["uz", "ru"]);
  await updateRows("b2b_managers", { lang }, { tg_id: me.id });
  return { lang };
}
async function aLocation(me: Me, b: Row): Promise<Row> {
  if (!has(b, "lat") || b.lat === null) return bad("lat");
  if (!has(b, "lon") || b.lon === null) return bad("lon");
  const p = pairOf(b, "global")!;
  const at = iso(now());
  await updateRows("b2b_managers", { last_lat: p.lat, last_lon: p.lon, last_loc_at: at }, { tg_id: me.id });
  return { last_loc_at: at };
}

// 7.4 businesses, 7.5 map_points — b2b_list_businesses does visibility, filters and sorts.
// Blogger ads: ad_days 1–365 = the newest ad is at most that many days old; advertised:true is short for 30.
// ad_days wins when both are sent.
function adDaysOf(b: Row): number | null {
  if (b.ad_days !== null && b.ad_days !== undefined) return int(b.ad_days, "ad_days", 1, 365);
  return bool(b.advertised) ? 30 : null;
}
function listFilters(me: Me, b: Row): Row {
  let q: string | null = null;
  if (b.q !== null && b.q !== undefined) {
    if (typeof b.q !== "string" && typeof b.q !== "number") return bad("q");
    q = String(b.q).replace(/\s+/g, " ").trim().slice(0, 100) || null;
  }
  const districts = list(b.district, "district");
  return {
    p_viewer: me.id, p_is_owner: isOwner(me), p_q: q,
    p_categories: enumList(b.category, "category", CATS),
    p_districts: districts && districts.length ? districts : null,
    p_statuses: enumList(b.status, "status", BIZ_STATUS),
    p_fresh_days: b.fresh_days === null || b.fresh_days === undefined ? null : int(b.fresh_days, "fresh_days", 1, 3650),
    p_mine: bool(b.mine), p_free: bool(b.free),
    p_assigned_to: isOwner(me) && b.assigned_to !== null && b.assigned_to !== undefined ? int(b.assigned_to, "assigned_to", 1, MAX_ID) : null,
    p_has_phone: bool(b.has_phone),
    p_ad_days: adDaysOf(b),
  };
}
async function listBusinesses(args: Row, limit: number, offset = 0): Promise<Row[]> {
  const out: Row[] = [];
  while (out.length < limit) { // the API answers 1000 rows at most: page through bigger lists
    const take = Math.min(1000, limit - out.length);
    const rows: Row[] = (await rpcRead("b2b_list_businesses", { ...args, p_limit: take, p_offset: offset + out.length })) ?? [];
    out.push(...rows);
    if (rows.length < take) break;
  }
  return out;
}
async function aBusinesses(me: Me, b: Row): Promise<Row> {
  const f = listFilters(me, b);
  if (b.sort !== null && b.sort !== undefined && (typeof b.sort !== "string" || !SORTS.includes(b.sort))) return bad("sort");
  const sort = typeof b.sort === "string" ? b.sort : "priority";
  const p = pairOf(b, "global");
  if (sort === "near" && !p) throw new HttpError(400, "need_location");
  const limit = clampInt(b.limit, "limit", 1, 100, 30), offset = clampInt(b.offset, "offset", 0, 10000, 0);
  const args = { ...f, p_lat: p?.lat ?? null, p_lon: p?.lon ?? null, p_max_distance_m: null, p_geo_only: false, p_sort: sort };
  const rows = await listBusinesses(args, limit, offset);
  let total = rows.length ? Number(rows[0].total_count) : 0;
  if (!rows.length && offset > 0) {
    const first = await listBusinesses(args, 1, 0);
    total = first.length ? Number(first[0].total_count) : 0;
  }
  return { items: rows.map((r) => bizFor(me, bizOut(r, r.assigned_name ?? null, r.distance_m, LIST_ADS))), total, limit, offset };
}
async function aMapPoints(me: Me, b: Row): Promise<Row> {
  const f = listFilters(me, b);
  const limit = clampInt(b.limit, "limit", 1, 3000, 2000);
  const rows = await listBusinesses({ ...f, p_lat: null, p_lon: null, p_max_distance_m: null, p_geo_only: true, p_sort: "priority" }, limit);
  const total = rows.length ? Number(rows[0].total_count) : 0;
  const points = rows.map((r) => ({
    id: Number(r.id), lat: Number(r.lat), lon: Number(r.lon), name: r.name, category: r.category, score: Number(r.score) || 0, status: r.status,
    assigned: r.assigned_to === null || r.assigned_to === undefined ? "free" : Number(r.assigned_to) === me.id ? "me" : "other",
    approx: r.geo_precision !== "exact", phone: r.phone ?? null, ad_last_at: r.ad_last_at ?? null,
  }));
  return { points, total, capped: total > limit };
}

// 7.6 business
async function aBusiness(me: Me, b: Row): Promise<Row> {
  const id = int(b.id, "id", 1, MAX_ID);
  const p = pairOf(b, "global");
  const biz = await visibleBiz(me, id);
  const own = (q: any) => (isOwner(me) ? q : q.eq("manager_id", me.id));
  const [acts, meetings, deals, openItems] = await Promise.all([
    db.from("b2b_activity").select("*").eq("business_id", id).order("created_at", { ascending: false }).order("id", { ascending: false }).limit(100),
    own(db.from("b2b_meetings").select("*").eq("business_id", id)).order("starts_at", { ascending: false }).limit(50),
    own(db.from("b2b_deals").select("*").eq("business_id", id)).order("created_at", { ascending: false }).limit(200),
    db.from("b2b_basket").select("*").eq("business_id", id).eq("status", "kutilmoqda").limit(1), // at most one (unique index)
  ]).then((rs: Row[]) => rs.map((r, i) => must<Row[]>(r, ["activity", "meetings", "deals", "basket"][i]) ?? []));
  const item = openItems[0] ?? null;
  const names = await namesOf([biz.assigned_to, ...acts.map((a) => a.manager_id), ...meetings.map((m) => m.manager_id), ...deals.map((d) => d.manager_id),
    item?.manager_id, item?.added_by]);
  const distance = p && biz.lat !== null && biz.lon !== null ? distM(p.lat, p.lon, Number(biz.lat), Number(biz.lon)) : null;
  const nowMs = now();
  // API §15: the open basket item, for a planner and for that item's driver (null for others). Sent at the top level and
  // inside `business` (detail only), so either read of the contract's «business.basket» finds it.
  const basket = item && (isPlanner(me) || Number(item.manager_id) === me.id) ? basketOut(item, names) : null;
  return {
    business: { ...bizFor(me, bizOut(biz, nameIn(names, biz.assigned_to), distance)), basket },
    activity: acts.map((a) => actFor(me, actOut(a, names))),
    meetings: meetings.map((m) => meetingOut(m, biz, names, nowMs)),
    deals: deals.map((d) => dealOut(d, biz, names)),
    basket,
  };
}

// 7.7 business_add
const normName = (s: unknown) => String(s ?? "").toLowerCase().replace(/[ʻʼ‘’`´]/g, "'").replace(/\s+/g, " ").trim();
async function duplicatesOf(phones: string[], name: string, p: { lat: number; lon: number } | null): Promise<Row[]> {
  const found = new Map<number, Row>();
  const cols = "id,name,lat,lon,phone,phone2,assigned_to";
  if (phones.length) {
    for (const col of ["phone", "phone2"]) {
      for (const r of must<Row[]>(await db.from("b2b_businesses").select(cols).in(col, phones), "duplicates") ?? []) found.set(Number(r.id), r);
    }
  }
  if (p) {
    const dLat = 100 / 111320, dLon = 100 / (111320 * Math.cos((p.lat * Math.PI) / 180)); // a 100 m box, then the exact 60 m
    const near: Row[] = must(await db.from("b2b_businesses").select(cols).gte("lat", p.lat - dLat).lte("lat", p.lat + dLat)
      .gte("lon", p.lon - dLon).lte("lon", p.lon + dLon).limit(500), "duplicates") ?? [];
    const key = normName(name);
    for (const r of near) {
      if (r.lat === null || r.lon === null) continue;
      if (distM(p.lat, p.lon, Number(r.lat), Number(r.lon)) <= 60 && normName(r.name) === key) found.set(Number(r.id), r);
    }
  }
  return [...found.values()].sort((a, b) => Number(a.id) - Number(b.id));
}
function manualScore(freshAt: string | null, today: string): { score: number; reasons: string[] } {
  let score = 20;
  const reasons: string[] = [];
  if (freshAt) {
    const age = daysBetween(today, freshAt);
    const tier: [number, string] | null = age <= 7 ? [45, "fresh_7d"] : age <= 30 ? [35, "fresh_30d"] : age <= 90 ? [25, "fresh_90d"]
      : age <= 180 ? [15, "fresh_180d"] : age <= 365 ? [8, "fresh_365d"] : null;
    if (tier) {
      score += tier[0];
      reasons.push(tier[1]);
    }
  }
  reasons.push("manual_added");
  return { score: Math.max(0, Math.min(100, score)), reasons };
}
async function aBusinessAdd(me: Me, b: Row): Promise<Row> {
  const nowMs = now(), today = tday(nowMs);
  const name = str(b.name, "name", 120, { min: 2 }) ?? bad("name");
  const category = enumOne(b.category, "category", CATS);
  const subcategory = str(b.subcategory, "subcategory", 80), address = str(b.address, "address", 200);
  const landmark = str(b.landmark, "landmark", 200), opening_hours = str(b.opening_hours, "opening_hours", 120);
  const notes = str(b.notes, "notes", 2000, { multiline: true });
  const district = districtOf(b.district);
  const p = pairOf(b, "fergana") ?? null;
  const geo_precision = b.geo_precision === null || b.geo_precision === undefined ? (p ? "exact" : "city") : enumOne(b.geo_precision, "geo_precision", GEO_PRECISION);
  const phone = phoneOf(b.phone, "phone"), phone2 = phoneOf(b.phone2, "phone2");
  const instagram = instagramOf(b.instagram), telegram = telegramOf(b.telegram), website = websiteOf(b.website);
  const isNew = bool(b.is_new_opening);
  let opened: string | null = null;
  if (isNew && b.opened_on !== null && b.opened_on !== undefined) {
    opened = dateOf(b.opened_on, "opened_on");
    const age = daysBetween(today, opened);
    if (age < 0 || age > 3650) return bad("opened_on");
  }
  let assignee: number | null = null, via: "claim" | "assign" = "claim";
  if (isOwner(me)) {
    if (b.assigned_to !== null && b.assigned_to !== undefined) {
      const t = int(b.assigned_to, "assigned_to", 1, MAX_ID);
      const r = t === me.id ? me.row : await mgrRow(t);
      if (t !== me.id && (!r || r.status !== "faol")) return bad("assigned_to");
      assignee = t;
      via = "assign";
    }
  } else {
    if (b.assigned_to !== null && b.assigned_to !== undefined && Number(b.assigned_to) !== me.id) throw new HttpError(403, "forbidden");
    const claim = b.claim === null || b.claim === undefined ? true : b.claim === true;
    if (claim || (b.assigned_to !== null && b.assigned_to !== undefined)) assignee = me.id;
  }
  // duplicates: the same phone anywhere, or the same name within 60 m (any status, any assignee)
  const dups = await duplicatesOf([phone, phone2].filter((x): x is string => !!x), name, p);
  if (dups.length) {
    const allVisible = dups.every((d) => canSee(me, d));
    if (!(bool(b.force) && allVisible)) throw new HttpError(409, "duplicate", { duplicate_id: Number(dups[0].id), duplicate_visible: canSee(me, dups[0]) });
  }
  const fresh_at = isNew ? opened ?? today : null;
  const { score, reasons } = manualScore(fresh_at, today);
  // source_ref = manual/<tg_id>/<unix ms> is unique with source: two adds in the same millisecond take the next one.
  let st: Row | undefined;
  for (let i = 0; !st; i++) {
    try {
      st = await insertRow("b2b_businesses", {
        name, category, subcategory, address, landmark, district, lat: p?.lat ?? null, lon: p?.lon ?? null, geo_precision, phone, phone2,
        instagram, telegram, website, opening_hours, notes, source: "manual", source_ref: `manual/${me.id}/${nowMs + i}`, source_url: null,
        added_by: me.id, confidence: "high", status: "yangi", is_chain: false, signals: isNew ? ["new_opening"] : [], fresh_at,
        fresh_basis: isNew ? "manual" : "unknown", score, score_reasons: reasons,
      });
    } catch (error) {
      if (!(error instanceof DbError && error.code === "23505" && i < 5)) throw error;
    }
  }
  if (!st) throw new Error("business insert failed");
  if (assignee !== null) {
    await claimBiz(st, assignee, null, via);
    if (assignee !== me.id) await notifyAssigned(assignee, st);
  }
  return { business: await bizResult(me, st) };
}

// 7.8 business_update
async function aBusinessUpdate(me: Me, b: Row): Promise<Row> {
  const id = int(b.id, "id", 1, MAX_ID);
  const patch: Row = {};
  if (has(b, "name")) patch.name = str(b.name, "name", 120, { min: 2 }) ?? bad("name");
  if (has(b, "category")) patch.category = enumOne(b.category, "category", CATS);
  for (const [k, max] of [["subcategory", 80], ["address", 200], ["landmark", 200], ["opening_hours", 120]] as [string, number][]) {
    if (has(b, k)) patch[k] = str(b[k], k, max);
  }
  if (has(b, "notes")) patch.notes = str(b.notes, "notes", 2000, { multiline: true });
  if (has(b, "district")) patch.district = districtOf(b.district);
  if (has(b, "lat") || has(b, "lon")) {
    const p = pairOf(b, "fergana");
    patch.lat = p?.lat ?? null;
    patch.lon = p?.lon ?? null;
  }
  if (has(b, "geo_precision")) patch.geo_precision = enumOne(b.geo_precision, "geo_precision", GEO_PRECISION);
  else if (patch.lat !== undefined && patch.lat !== null) patch.geo_precision = "exact"; // a new point without a precision is a GPS fix
  if (has(b, "phone")) patch.phone = phoneOf(b.phone, "phone");
  if (has(b, "phone2")) patch.phone2 = phoneOf(b.phone2, "phone2");
  if (has(b, "instagram")) patch.instagram = instagramOf(b.instagram);
  if (has(b, "telegram")) patch.telegram = telegramOf(b.telegram);
  if (has(b, "website")) patch.website = websiteOf(b.website);
  if (has(b, "is_chain") && b.is_chain !== null) {
    if (!isOwner(me)) throw new HttpError(403, "forbidden");
    patch.is_chain = bool(b.is_chain);
  }
  const st = await heldBiz(me, id);
  await patchBiz(st, patch);
  return { business: await bizResult(me, st) };
}

// 7.9 business_status
async function aBusinessStatus(me: Me, b: Row): Promise<Row> {
  const id = int(b.id, "id", 1, MAX_ID);
  const status = enumOne(b.status, "status", BIZ_STATUS);
  const note = str(b.note, "note", 1000, { multiline: true });
  const st = await heldBiz(me, id);
  if (status === "mijoz" && !isOwner(me)) throw new HttpError(403, "forbidden");
  await setStatus(me, st, status, "manual", note);
  if (status === "yopiq") await dropBasketItem(id); // API §15.5: a closed business leaves the basket
  return { business: await bizResult(me, st) };
}

// 7.10 business_claim, 7.11 business_release, 7.12 business_assign
async function aBusinessClaim(me: Me, b: Row): Promise<Row> {
  const id = int(b.id, "id", 1, MAX_ID);
  const st = await getBiz(id);
  const limit = isOwner(me) ? null : (await loadSettings()).claim_limit;
  const already = await claimBiz(st, me.id, limit, "claim");
  return { already, business: await bizResult(me, st) };
}
async function aBusinessRelease(me: Me, b: Row): Promise<Row> {
  const id = int(b.id, "id", 1, MAX_ID);
  const st = await getBiz(id);
  if (st.assigned_to === null || st.assigned_to === undefined) return { already: true, business: await bizResult(me, st) };
  if (!isOwner(me) && Number(st.assigned_to) !== me.id) throw new HttpError(403, "not_yours");
  await moveBiz(me, st, null, "release");
  await dropBasketItem(id); // API §15.5: a released business leaves the basket
  return { already: false, business: await bizResult(me, st) };
}
async function aBusinessAssign(me: Me, b: Row): Promise<Row> {
  const id = int(b.id, "id", 1, MAX_ID);
  if (!has(b, "manager_id")) return bad("manager_id");
  let to: number | null = null;
  if (b.manager_id !== null) {
    to = int(b.manager_id, "manager_id", 1, MAX_ID);
    const r = await mgrRow(to);
    if (!r || r.status !== "faol") return bad("manager_id");
  }
  const st = await getBiz(id);
  const current = numOrNull(st.assigned_to);
  if (current === to) return { already: true, business: await bizResult(me, st) };
  if (current === null && to !== null) await claimBiz(st, to, null, "assign");
  else await moveBiz(me, st, to, "assign");
  await dropBasketItem(id, to); // API §15.5: the item leaves the old driver's basket
  if (to !== null && to !== me.id) await notifyAssigned(to, st);
  return { already: false, business: await bizResult(me, st) };
}

// 7.13 activity_add
async function aActivityAdd(me: Me, b: Row): Promise<Row> {
  const bid = int(b.business_id, "business_id", 1, MAX_ID);
  const kind = enumOne(b.kind, "kind", USER_KINDS);
  let outcome: string | null = null;
  if (kind === "izoh") {
    if (b.outcome !== null && b.outcome !== undefined) return bad("outcome");
  } else outcome = enumOne(b.outcome, "outcome", OUTCOMES);
  const text = str(b.text, "text", 1000, { multiline: true });
  if (kind === "izoh" && !text) return bad("text");
  const p = pairOf(b, "global") ?? null;
  const st = await visibleBiz(me, bid);
  const nowIso = iso(now());
  if (!isOwner(me) && (st.assigned_to === null || st.assigned_to === undefined) && kind !== "izoh") await claimBiz(st, me.id, null, "auto");
  const act = await insertRow("b2b_activity", { business_id: bid, manager_id: me.id, kind, outcome, text, lat: p?.lat ?? null, lon: p?.lon ?? null, meta: {} });
  const touch = { last_activity_at: nowIso };
  if ((kind === "tashrif" || kind === "qongiroq") && (st.status === "yangi" || st.status === "rejada")) await setStatus(me, st, "boglanildi", "activity", null, touch);
  else await patchBiz(st, touch);
  // API §15: a visit closes the business's open basket item, whoever's basket it is in (0 rows when there is none)
  if (kind === "tashrif") await updateRows("b2b_basket", { status: "bajarildi", done_at: nowIso, updated_at: nowIso }, { business_id: bid, status: "kutilmoqda" });
  if (kind === "tashrif" && p) await updateRows("b2b_managers", { last_lat: p.lat, last_lon: p.lon, last_loc_at: nowIso }, { tg_id: me.id });
  const names = await namesOf([me.id]);
  return { activity: actOut(act, names), business: await bizResult(me, st) };
}

// 7.14 meetings, 7.15 meeting
async function aMeetings(me: Me, b: Row): Promise<Row> {
  const nowMs = now(), nowIso = iso(nowMs);
  const range = b.range === null || b.range === undefined ? "today" : enumOne(b.range, "range", ["today", "upcoming", "past", "date"]);
  let day = tday(nowMs);
  if (range === "date") day = dateOf(b.date, "date");
  const forManager = isOwner(me) ? (b.manager_id === null || b.manager_id === undefined ? null : int(b.manager_id, "manager_id", 1, MAX_ID)) : me.id;
  const statuses = enumList(b.status, "status", MEETING_STATUS);
  const scope = (q: any) => (forManager === null ? q : q.eq("manager_id", forManager));
  let q: any = scope(db.from("b2b_meetings").select("*"));
  if (range === "today" || range === "date") q = q.gte("starts_at", iso(dayStart(day))).lt("starts_at", iso(dayStart(day) + DAY)).order("starts_at").order("id").limit(500);
  else if (range === "upcoming") q = q.eq("status", "rejada").gte("starts_at", nowIso).order("starts_at").order("id").limit(200);
  else q = q.lt("starts_at", nowIso).order("starts_at", { ascending: false }).order("id", { ascending: false }).limit(100);
  if (statuses) q = q.in("status", statuses);
  const today = tday(nowMs);
  const [rows, cToday, cUpcoming, cNeeds] = await Promise.all([
    q.then((r: Row) => must<Row[]>(r, "meetings") ?? []),
    countOf(scope(counter("b2b_meetings").gte("starts_at", iso(dayStart(today))).lt("starts_at", iso(dayStart(today) + DAY)).neq("status", "bekor")), "today"),
    countOf(scope(counter("b2b_meetings").eq("status", "rejada").gte("starts_at", nowIso)), "upcoming"),
    needsResultCount(forManager, nowMs),
  ]);
  const { biz, names } = await refsOf(rows);
  return {
    meetings: rows.map((m: Row) => meetingOut(m, biz.get(Number(m.business_id)), names, nowMs)),
    counts: { today: cToday, upcoming: cUpcoming, needs_result: cNeeds },
  };
}
async function visibleMeeting(me: Me, id: number): Promise<Row> {
  const m = await one("b2b_meetings", "id", id);
  if (!m) throw new HttpError(404, "not_found");
  if (!isOwner(me) && Number(m.manager_id) !== me.id) throw new HttpError(403, "not_yours");
  return m;
}
async function meetingResult(row: Row, st: Row | null): Promise<Row> {
  const fresh = isDry() || !row.id ? row : (await one("b2b_meetings", "id", row.id)) ?? row;
  const { biz, names } = await refsOf([fresh], st);
  return meetingOut(fresh, biz.get(Number(fresh.business_id)), names, now());
}
async function aMeeting(me: Me, b: Row): Promise<Row> {
  const m = await visibleMeeting(me, int(b.id, "id", 1, MAX_ID));
  return { meeting: await meetingResult(m, null) };
}

// 7.16 meeting_save
const startsOk = (ms: number, nowMs: number) => ms >= nowMs - DAY && ms <= nowMs + 366 * DAY;
async function aMeetingSave(me: Me, b: Row): Promise<Row> {
  const nowMs = now(), nowIso = iso(nowMs);
  if (b.id === null || b.id === undefined) { // create
    const bid = int(b.business_id, "business_id", 1, MAX_ID);
    if (b.starts_at === null || b.starts_at === undefined) return bad("starts_at");
    const start = tsOf(b.starts_at, "starts_at");
    if (!startsOk(start, nowMs)) return bad("starts_at");
    const duration_min = b.duration_min === null || b.duration_min === undefined ? 30 : int(b.duration_min, "duration_min", 5, 600);
    const place = str(b.place, "place", 200), purpose = str(b.purpose, "purpose", 300, { multiline: true });
    const manager = (await managerParam(me, b)) ?? me.id;
    const st = await visibleBiz(me, bid);
    await takeFor(st, manager);
    const row = await insertRow("b2b_meetings", {
      business_id: bid, manager_id: manager, starts_at: iso(start), duration_min, place, purpose, status: "rejada", created_by: me.id,
    });
    const touch = { last_activity_at: nowIso };
    if (!["uchrashuv", "muzokara", "mijoz"].includes(st.status)) await setStatus(me, st, "uchrashuv", "meeting", null, touch);
    else await patchBiz(st, touch);
    const meeting = await meetingResult(row, st);
    if (isOwner(me) && manager !== me.id) await notifyMeetingSet(manager, meeting);
    return { meeting };
  }
  const id = int(b.id, "id", 1, MAX_ID);
  const m = await visibleMeeting(me, id);
  if (m.status !== "rejada") throw new HttpError(409, "meeting_closed");
  if (b.business_id !== null && b.business_id !== undefined && Number(b.business_id) !== Number(m.business_id)) return bad("business_id");
  const patch: Row = {};
  if (has(b, "starts_at")) {
    const start = b.starts_at === null ? bad("starts_at") : tsOf(b.starts_at, "starts_at");
    if (!startsOk(start, nowMs)) return bad("starts_at");
    patch.starts_at = iso(start);
  }
  if (has(b, "duration_min")) patch.duration_min = b.duration_min === null ? 30 : int(b.duration_min, "duration_min", 5, 600);
  if (has(b, "place")) patch.place = str(b.place, "place", 200);
  if (has(b, "purpose")) patch.purpose = str(b.purpose, "purpose", 300, { multiline: true });
  const manager = await managerParam(me, b);
  const moved = manager !== undefined && manager !== Number(m.manager_id);
  if (moved) {
    await takeFor(await getBiz(Number(m.business_id)), manager!);
    patch.manager_id = manager;
  }
  if (Object.keys(patch).length) await updateIf("b2b_meetings", patch, { id, status: "rejada" }, new HttpError(409, "meeting_closed"));
  const meeting = await meetingResult({ ...m, ...patch, updated_at: nowIso }, null);
  if (moved && isOwner(me) && manager !== me.id) await notifyMeetingSet(manager!, meeting);
  return { meeting };
}

// 7.17 meeting_result
async function aMeetingResult(me: Me, b: Row): Promise<Row> {
  const nowMs = now(), nowIso = iso(nowMs);
  const id = int(b.id, "id", 1, MAX_ID);
  const result = enumOne(b.result, "result", ["otkazildi", "kochirildi", "bekor"]);
  const note = str(b.note, "note", 1000, { multiline: true });
  if (b.next !== null && b.next !== undefined && (typeof b.next !== "object" || Array.isArray(b.next))) return bad("next");
  const m = await visibleMeeting(me, id);
  if (m.status !== "rejada") throw new HttpError(409, "meeting_closed");
  let next: Row | null = null;
  if (b.next) {
    const n: Row = b.next;
    if (n.starts_at === null || n.starts_at === undefined) return bad("next.starts_at");
    const start = tsOf(n.starts_at, "next.starts_at");
    if (!(start > nowMs && start <= nowMs + 366 * DAY)) return bad("next.starts_at");
    next = {
      starts_at: iso(start),
      duration_min: has(n, "duration_min") ? (n.duration_min === null ? 30 : int(n.duration_min, "next.duration_min", 5, 600)) : Number(m.duration_min) || 30,
      place: has(n, "place") ? str(n.place, "next.place", 200) : m.place ?? null,
      purpose: has(n, "purpose") ? str(n.purpose, "next.purpose", 300, { multiline: true }) : m.purpose ?? null,
    };
  }
  if (result === "kochirildi" && !next) return bad("next");
  // Close it first, only if it is still 'rejada' (a second submit or a retry gets 409 and creates no second follow-up).
  const mpatch: Row = { status: result, result_note: note, result_at: nowIso };
  await updateIf("b2b_meetings", mpatch, { id, status: "rejada" }, new HttpError(409, "meeting_closed"));
  let nextRow: Row | null = null;
  if (next) {
    nextRow = await insertRow("b2b_meetings", { business_id: m.business_id, manager_id: m.manager_id, ...next, status: "rejada", created_by: me.id });
    await updateRows("b2b_meetings", { next_meeting_id: nextRow.id }, { id });
    mpatch.next_meeting_id = nextRow.id;
  }
  const st = await getBiz(Number(m.business_id));
  const touch = { last_activity_at: nowIso };
  if (result === "otkazildi" && ["yangi", "rejada", "boglanildi", "uchrashuv"].includes(st.status)) await setStatus(me, st, "muzokara", "meeting_result", null, touch);
  else if (result === "bekor" && !next && st.status === "uchrashuv") await setStatus(me, st, "boglanildi", "meeting_result", null, touch);
  else await patchBiz(st, touch);
  return {
    meeting: await meetingResult({ ...m, ...mpatch, updated_at: nowIso }, st),
    next: nextRow ? await meetingResult(nextRow, st) : null,
  };
}

// 7.18 deals
async function aDeals(me: Me, b: Row): Promise<Row> {
  const stages = enumList(b.stage, "stage", DEAL_STAGES);
  const forManager = isOwner(me) ? (b.manager_id === null || b.manager_id === undefined ? null : int(b.manager_id, "manager_id", 1, MAX_ID)) : me.id;
  const bizId = b.business_id === null || b.business_id === undefined ? null : int(b.business_id, "business_id", 1, MAX_ID);
  const limit = clampInt(b.limit, "limit", 1, 500, 300);
  const scope = (q: any) => {
    if (forManager !== null) q = q.eq("manager_id", forManager);
    if (stages) q = q.in("stage", stages);
    if (bizId !== null) q = q.eq("business_id", bizId);
    return q;
  };
  const [rows, all] = await Promise.all([
    scope(db.from("b2b_deals").select("*")).order("updated_at", { ascending: false }).order("id", { ascending: false }).limit(limit)
      .then((r: Row) => must<Row[]>(r, "deals") ?? []),
    pages((from, to) => scope(db.from("b2b_deals").select("id,stage,amount,paid_amount,commission_pct")).order("id").range(from, to), "deal totals"),
  ]);
  const by_stage: Row = {};
  for (const s of DEAL_STAGES) by_stage[s] = { count: 0, amount: 0 };
  let open_count = 0, open_amount = 0, expected_commission = 0, paid_amount = 0, commission_earned = 0;
  for (const d of all) {
    const amount = Number(d.amount) || 0;
    if (by_stage[d.stage]) {
      by_stage[d.stage].count++;
      by_stage[d.stage].amount += amount;
    }
    if (OPEN_STAGES.includes(d.stage)) {
      open_count++;
      open_amount += amount;
      expected_commission += commissionOf(amount, d.commission_pct);
    }
    if (d.stage === "tolandi") {
      paid_amount += Number(d.paid_amount) || 0;
      commission_earned += commissionOf(d.paid_amount, d.commission_pct);
    }
  }
  const { biz, names } = await refsOf(rows);
  return {
    deals: rows.map((d: Row) => dealOut(d, biz.get(Number(d.business_id)), names)),
    totals: { by_stage, open_count, open_amount, expected_commission, paid_amount, commission_earned },
  };
}

// 7.19 deal_save
function stageParam(me: Me, v: unknown): string | undefined {
  if (v === null || v === undefined) return undefined;
  if (v === "tolandi") {
    if (!isOwner(me)) throw new HttpError(403, "forbidden");
    return bad("stage");
  }
  return enumOne(v, "stage", OPEN_STAGES);
}
async function visibleDeal(me: Me, id: number): Promise<Row> {
  const d = await one("b2b_deals", "id", id);
  if (!d) throw new HttpError(404, "not_found");
  if (!isOwner(me) && Number(d.manager_id) !== me.id) throw new HttpError(403, "not_yours");
  return d;
}
async function dealResult(row: Row, st: Row | null): Promise<Row> {
  const fresh = isDry() || !row.id ? row : (await one("b2b_deals", "id", row.id)) ?? row;
  const { biz, names } = await refsOf([fresh], st);
  return dealOut(fresh, biz.get(Number(fresh.business_id)), names);
}
async function commissionFor(me: Me, manager: number): Promise<number> {
  const r = manager === me.id ? me.row : await mgrRow(manager);
  const pct = Number(r?.commission_pct);
  return r && Number.isFinite(pct) ? pct : (await loadSettings()).default_commission_pct;
}
async function aDealSave(me: Me, b: Row): Promise<Row> {
  const nowIso = iso(now());
  if (b.id === null || b.id === undefined) { // create
    const bid = int(b.business_id, "business_id", 1, MAX_ID);
    const title = str(b.title, "title", 120, { min: 2 }) ?? "Kontent kampaniyasi";
    const pkg = str(b.package, "package", 80);
    const amount = b.amount === null || b.amount === undefined ? 0 : int(b.amount, "amount", 0, MAX_MONEY);
    const stage = stageParam(me, b.stage) ?? "yangi";
    const expected_date = b.expected_date === null || b.expected_date === undefined ? null : dateOf(b.expected_date, "expected_date");
    const note = str(b.note, "note", 1000, { multiline: true });
    const manager = (await managerParam(me, b)) ?? me.id;
    const st = await visibleBiz(me, bid);
    await takeFor(st, manager);
    const row = await insertRow("b2b_deals", {
      business_id: bid, manager_id: manager, title, package: pkg, amount, stage, expected_date, note,
      commission_pct: await commissionFor(me, manager), created_by: me.id,
    });
    const touch = { last_activity_at: nowIso };
    if (!["muzokara", "mijoz"].includes(st.status)) await setStatus(me, st, "muzokara", "deal", null, touch);
    else await patchBiz(st, touch);
    return { deal: await dealResult(row, st) };
  }
  const id = int(b.id, "id", 1, MAX_ID);
  const patch: Row = {};
  if (has(b, "title")) patch.title = str(b.title, "title", 120, { min: 2 }) ?? bad("title");
  if (has(b, "package")) patch.package = str(b.package, "package", 80);
  if (has(b, "amount")) patch.amount = b.amount === null ? bad("amount") : int(b.amount, "amount", 0, MAX_MONEY);
  const stage = stageParam(me, b.stage);
  if (stage !== undefined) patch.stage = stage;
  if (has(b, "expected_date")) patch.expected_date = b.expected_date === null ? null : dateOf(b.expected_date, "expected_date");
  if (has(b, "note")) patch.note = str(b.note, "note", 1000, { multiline: true });
  const d = await visibleDeal(me, id);
  if (d.stage === "tolandi") throw new HttpError(409, "deal_closed");
  if (d.stage === "yoqotildi") {
    if (stage === undefined) throw new HttpError(409, "deal_closed");
    patch.closed_at = null;
    patch.lost_reason = null;
  }
  const manager = await managerParam(me, b);
  if (manager !== undefined && manager !== Number(d.manager_id)) {
    await takeFor(await getBiz(Number(d.business_id)), manager);
    patch.manager_id = manager;
    patch.commission_pct = await commissionFor(me, manager);
  }
  // only if the stage is still the one read above (a payment confirmed in between is never undone: 409 deal_closed)
  if (Object.keys(patch).length) await updateIf("b2b_deals", patch, { id, stage: d.stage }, new HttpError(409, "deal_closed"));
  return { deal: await dealResult({ ...d, ...patch, updated_at: nowIso }, null) };
}

// 7.18a deal — one deal (deep links)
async function aDeal(me: Me, b: Row): Promise<Row> {
  const d = await visibleDeal(me, int(b.id, "id", 1, MAX_ID));
  const { biz, names } = await refsOf([d]);
  return { deal: dealOut(d, biz.get(Number(d.business_id)), names) };
}

// 7.20 deal_paid (owner)
async function aDealPaid(me: Me, b: Row): Promise<Row> {
  const nowMs = now(), nowIso = iso(nowMs);
  const id = int(b.id, "id", 1, MAX_ID);
  if (b.paid_amount === null || b.paid_amount === undefined) return bad("paid_amount");
  const paid_amount = int(b.paid_amount, "paid_amount", 1, MAX_MONEY);
  let paidMs = nowMs;
  if (b.paid_at !== null && b.paid_at !== undefined) {
    paidMs = typeof b.paid_at === "string" && /^\d{4}-\d{2}-\d{2}$/.test(b.paid_at) ? dayStart(dateOf(b.paid_at, "paid_at")) + 12 * HOUR : tsOf(b.paid_at, "paid_at");
    if (paidMs > nowMs + DAY) return bad("paid_at");
  }
  const note = b.note === null || b.note === undefined ? undefined : str(b.note, "note", 1000, { multiline: true });
  const d = await one("b2b_deals", "id", id);
  if (!d) throw new HttpError(404, "not_found");
  const first = d.stage !== "tolandi";
  const patch: Row = {
    stage: "tolandi", paid_amount, paid_at: iso(paidMs), paid_confirmed_by: me.id, closed_at: d.closed_at ?? nowIso,
    ...(note !== undefined ? { note } : {}),
  };
  await updateRows("b2b_deals", patch, { id });
  const st = await getBiz(Number(d.business_id));
  const touch = { last_activity_at: nowIso };
  if (st.status !== "mijoz") await setStatus(me, st, "mijoz", "deal_paid", null, touch);
  else await patchBiz(st, touch);
  const deal = await dealResult({ ...d, ...patch, updated_at: nowIso }, st);
  if (first && Number(d.manager_id) !== me.id) await notifyDealPaid(Number(d.manager_id), deal);
  return { deal };
}

// 7.21 deal_lost
async function aDealLost(me: Me, b: Row): Promise<Row> {
  const nowIso = iso(now());
  const id = int(b.id, "id", 1, MAX_ID);
  const reason = str(b.reason, "reason", 500, { multiline: true });
  const d = await visibleDeal(me, id);
  if (d.stage === "tolandi") throw new HttpError(409, "deal_closed");
  let patch: Row;
  const closed = new HttpError(409, "deal_closed"); // the stage changed in between (e.g. the payment was just confirmed)
  if (d.stage === "yoqotildi") {
    patch = { lost_reason: reason };
    await updateIf("b2b_deals", patch, { id, stage: d.stage }, closed);
  } else {
    patch = { stage: "yoqotildi", lost_reason: reason, closed_at: nowIso };
    await updateIf("b2b_deals", patch, { id, stage: d.stage }, closed);
    await updateRows("b2b_businesses", { last_activity_at: nowIso }, { id: Number(d.business_id) });
  }
  return { deal: await dealResult({ ...d, ...patch, updated_at: nowIso }, null) };
}

// 7.22 stats
const COUNTER_KEYS = ["visits", "calls", "meetings_held", "deals_new", "deals_won", "revenue", "commission", "businesses_added"];
const zeroCounters = (): Row => Object.fromEntries(COUNTER_KEYS.map((k) => [k, 0]));
const zeroPeriods = (): Row => ({ today: zeroCounters(), week: zeroCounters(), month: zeroCounters() });
function addCounters(into: Row, r: Row) {
  for (const k of COUNTER_KEYS) into[k] += Number(r[k]) || 0;
}
async function openPipeline(managers: number[] | null): Promise<Map<number, Row>> {
  const rows = await pages((from, to) => {
    let q: any = db.from("b2b_deals").select("id,manager_id,amount,commission_pct").in("stage", OPEN_STAGES);
    if (managers) q = q.in("manager_id", managers.length ? managers : [-1]);
    return q.order("id").range(from, to);
  }, "pipeline");
  const m = new Map<number, Row>();
  for (const d of rows) {
    const k = Number(d.manager_id);
    const p = m.get(k) ?? { open_count: 0, open_amount: 0, expected_commission: 0 };
    p.open_count++;
    p.open_amount += Number(d.amount) || 0;
    p.expected_commission += commissionOf(d.amount, d.commission_pct);
    m.set(k, p);
  }
  return m;
}
const emptyPipeline = () => ({ open_count: 0, open_amount: 0, expected_commission: 0 });
async function aStats(me: Me): Promise<Row> {
  const nowIso = iso(now());
  if (!isOwner(me)) {
    const [rows, pipe, s] = await Promise.all([
      rpcRead("b2b_stats", { p_now: nowIso, p_manager: me.id }) as Promise<Row[]>,
      openPipeline([me.id]),
      loadSettings(),
    ]);
    const periods = zeroPeriods();
    for (const r of rows ?? []) if (Number(r.manager_id) === me.id && periods[r.period]) addCounters(periods[r.period], r);
    const pct = Number(me.row?.commission_pct);
    return { scope: "me", periods, pipeline: pipe.get(me.id) ?? emptyPipeline(), commission_pct: me.row && Number.isFinite(pct) ? pct : s.default_commission_pct };
  }
  const [rows, team, pipe] = await Promise.all([
    rpcRead("b2b_stats", { p_now: nowIso, p_manager: null }) as Promise<Row[]>,
    db.from("b2b_managers").select("*").in("status", ["faol", "bloklangan"]).limit(1000).then((r: Row) => must<Row[]>(r, "team") ?? []),
    openPipeline(null),
  ]);
  const per = new Map<number, Row>();
  for (const m of team) per.set(Number(m.tg_id), zeroPeriods());
  for (const r of rows ?? []) {
    const p = per.get(Number(r.manager_id));
    if (p && p[r.period]) addCounters(p[r.period], r);
  }
  const periods = zeroPeriods(), pipeline = emptyPipeline();
  const managers = team.map((m) => {
    const id = Number(m.tg_id), mp = per.get(id)!, pp = pipe.get(id) ?? emptyPipeline();
    for (const k of ["today", "week", "month"]) addCounters(periods[k], mp[k]);
    pipeline.open_count += pp.open_count;
    pipeline.open_amount += pp.open_amount;
    pipeline.expected_commission += pp.expected_commission;
    return {
      tg_id: id, name: displayName(m), username: m.username ?? null, role: m.role === "owner" ? "owner" : "manager", status: m.status,
      commission_pct: Number(m.commission_pct ?? 15), periods: mp, pipeline: pp,
    };
  });
  managers.sort((a, b) => b.periods.month.revenue - a.periods.month.revenue || b.periods.month.visits - a.periods.month.visits || a.name.localeCompare(b.name));
  return { scope: "team", periods, pipeline, managers };
}

// 7.23 managers, 7.24 manager_save (owner)
async function aManagers(_me: Me, b: Row): Promise<Row> {
  const statuses = enumList(b.status, "status", MGR_STATUS);
  let q: any = db.from("b2b_managers").select("*");
  if (statuses) q = q.in("status", statuses);
  const rows: Row[] = must(await q.order("created_at", { ascending: false }).limit(1000), "managers") ?? [];
  const order = (s: string) => (s === "kutilmoqda" ? 0 : s === "faol" ? 1 : 2);
  rows.sort((a, b) => order(a.status) - order(b.status)
    || (a.status === "kutilmoqda" ? Date.parse(b.created_at) - Date.parse(a.created_at) : displayName(a).localeCompare(displayName(b))));
  const counts = await Promise.all(rows.map((r) => managerCounts(Number(r.tg_id))));
  return { managers: rows.map((r, i) => managerOut(r, r.role === "owner" ? "owner" : "manager", counts[i].assigned, counts[i].open)) };
}
async function aManagerSave(me: Me, b: Row): Promise<Row> {
  const tgId = int(b.tg_id, "tg_id", 1, MAX_ID);
  const status = b.status === null || b.status === undefined ? undefined : enumOne(b.status, "status", MGR_STATUS);
  let pct: number | undefined;
  if (b.commission_pct !== null && b.commission_pct !== undefined) {
    pct = num(b.commission_pct, "commission_pct", 0, 50);
    if (!twoDecimals(pct)) return bad("commission_pct");
  }
  const name = has(b, "name") ? str(b.name, "name", 80) : undefined;
  // API §15: the operator right; absent or null = unchanged, else a §5 boolean (only JSON true is true), as is_chain
  const canPlan = has(b, "can_plan") && b.can_plan !== null ? bool(b.can_plan) : undefined;
  const release = bool(b.release);
  const row = await mgrRow(tgId);
  if (!row) throw new HttpError(404, "not_found");
  const changed = status !== undefined && status !== row.status;
  // Only a CURRENT owner (tg_chatlar) is protected; a stale owner row (removed from tg_chatlar) is an ordinary row.
  if (changed && (await staffOwner(tgId))) throw new HttpError(409, "is_owner");
  const nowIso = iso(now());
  const patch: Row = {};
  if (pct !== undefined) patch.commission_pct = pct;
  if (name !== undefined) patch.name = name;
  if (canPlan !== undefined) patch.can_plan = canPlan;
  if (changed) {
    patch.status = status;
    if (row.role === "owner") patch.role = "manager"; // owner rights come only from tg_chatlar
    if (status === "faol") {
      patch.approved_at = nowIso;
      patch.approved_by = me.id;
    }
  }
  if (Object.keys(patch).length) await updateRows("b2b_managers", patch, { tg_id: tgId });
  const fresh = isDry() ? { ...row, ...patch } : (await mgrRow(tgId)) ?? { ...row, ...patch };
  if (changed && status === "faol") await sendApproved(fresh);
  // rejecting a join request is not a block: the applicant gets the same text as from the bot's ❌ button (§8.4)
  if (changed && status === "bloklangan") await send(tgId, L(row.status === "kutilmoqda" ? TX.rejected : TX.blockedNotice, rowLang(fresh)));
  if (changed && row.status === "kutilmoqda") await editJoinCopies(fresh, status === "faol", meName(me));
  let released = 0;
  if (release && fresh.status === "bloklangan") {
    if (isDry()) {
      dryOut()!.push({ method: "db", op: "rpc", fn: "b2b_release_manager", args: { p_manager: tgId, p_by: me.id } });
      released = await countOf(counter("b2b_businesses").eq("assigned_to", tgId).neq("status", "mijoz"), "release");
    } else released = Number(must(await db.rpc("b2b_release_manager", { p_manager: tgId, p_by: me.id }), "release")) || 0;
  }
  const c = await managerCounts(tgId);
  return { manager: managerOut(fresh, fresh.role === "owner" ? "owner" : "manager", c.assigned, c.open), released };
}

// 7.25 settings_get, 7.26 settings_save (owner)
async function aSettingsGet(): Promise<Row> {
  return { settings: settingsView(await loadSettings()) };
}
async function aSettingsSave(me: Me, b: Row): Promise<Row> {
  const cur = await loadSettings();
  const put: Row = {};
  if (has(b, "default_commission_pct")) {
    const v = num(b.default_commission_pct, "default_commission_pct", 0, 50);
    if (!twoDecimals(v)) return bad("default_commission_pct");
    put.default_commission_pct = v;
  }
  if (has(b, "packages")) {
    if (!Array.isArray(b.packages) || b.packages.length > 30) return bad("packages");
    const used = new Set<string>();
    const items: Row[] = b.packages.map((p: unknown, i: number) => {
      if (!p || typeof p !== "object" || Array.isArray(p)) return bad(`packages.${i}`);
      const it = p as Row;
      const name = str(it.name, `packages.${i}.name`, 80) ?? bad(`packages.${i}.name`);
      const price = it.price === null || it.price === undefined ? null : int(it.price, `packages.${i}.price`, 0, MAX_MONEY);
      let id: string | null = null;
      if (it.id !== null && it.id !== undefined && it.id !== "") {
        if (typeof it.id !== "string" || !/^[a-z0-9_-]{1,32}$/.test(it.id) || used.has(it.id)) return bad(`packages.${i}.id`);
        id = it.id;
        used.add(id);
      }
      return { id, name, price };
    });
    let k = 1;
    for (const it of items) {
      if (it.id) continue;
      while (used.has(`p${k}`)) k++;
      it.id = `p${k}`;
      used.add(it.id);
    }
    put.packages = items;
  }
  if (has(b, "digest")) {
    const g = b.digest;
    if (!g || typeof g !== "object" || Array.isArray(g)) return bad("digest");
    const dg: Row = { ...cur.digest };
    for (const k of ["morning", "evening"]) {
      if (has(g, k)) {
        if (typeof g[k] !== "string" || !HHMM_RE.test(g[k])) return bad(`digest.${k}`);
        dg[k] = g[k];
      }
    }
    if (has(g, "days")) {
      if (!Array.isArray(g.days) || !g.days.length || g.days.some((x: unknown) => !intIn(x, 1, 7))) return bad("digest.days");
      dg.days = [...new Set<number>(g.days)].sort((x, y) => x - y);
    }
    if (has(g, "enabled")) dg.enabled = bool(g.enabled);
    put.digest = dg;
  }
  if (has(b, "reminder_minutes")) put.reminder_minutes = int(b.reminder_minutes, "reminder_minutes", 10, 240);
  if (has(b, "claim_limit")) put.claim_limit = int(b.claim_limit, "claim_limit", 1, 500);
  if (has(b, "center")) {
    const c = b.center;
    if (!c || typeof c !== "object" || typeof c.lat !== "number" || typeof c.lon !== "number" || !inFergana(c.lat, c.lon)) return bad("center");
    put.center = { lat: c.lat, lon: c.lon };
  }
  for (const [key, value] of Object.entries(put)) await upsertRow("b2b_settings", { key, value, updated_by: me.id }, "key");
  const merged = isDry() ? { ...cur, ...put } as Settings : await loadSettings();
  return { settings: settingsView(merged) };
}

// ---------- «Savat», the visit basket (API §15) ----------
// A planner (owner or can_plan operator) puts businesses into a driver's basket; the driver drives through it, nearest
// first, and a visit (activity_add 'tashrif') or basket_done closes the item. At most one open item per business
// (unique index on business_id where status = 'kutilmoqda').
const BASKET_MAX = 200; // open items returned per basket
const BASKET_ADD_MAX = 50; // business_ids per basket_add
const BASKET_NOTE_MAX = 300; // = the b2b_basket_note_chk check
// The driver's open items: created_at asc, or with p distance_m asc (items without coordinates last). `business` is the
// list shape of §7.4 (newest 2 ads, distance_m from p). ownOnly (a driver who is not a planner): the §4.2 visibility still
// holds, so an item whose business went to a colleague after it was put into the basket is left out.
async function basketItems(me: Me, driver: number, p: { lat: number; lon: number } | null, ownOnly: boolean): Promise<Row[]> {
  const rows: Row[] = must(await db.from("b2b_basket").select("*").eq("manager_id", driver).eq("status", "kutilmoqda")
    .order("created_at").order("id").limit(BASKET_MAX), "basket") ?? [];
  if (!rows.length) return [];
  const found: Row[] = must(await db.from("b2b_businesses").select("*").in("id", uniqIds(rows.map((r) => r.business_id))), "basket businesses") ?? [];
  const biz = new Map<number, Row>();
  for (const x of found) biz.set(Number(x.id), x);
  const names = await namesOf([...found.map((x) => x.assigned_to), ...rows.map((r) => r.added_by)]);
  const items: Row[] = [];
  for (const r of rows) {
    const x = biz.get(Number(r.business_id));
    if (!x || (ownOnly && !canSee(me, x))) continue;
    const distance = p && x.lat !== null && x.lon !== null ? distM(p.lat, p.lon, Number(x.lat), Number(x.lon)) : null;
    items.push({
      id: Number(r.id), business_id: Number(r.business_id), manager_id: Number(r.manager_id), note: r.note ?? null,
      // the §6 Business added_by rule: a non-owner gets only his own id
      added_by: isOwner(me) || Number(r.added_by) === me.id ? numOrNull(r.added_by) : null,
      added_by_name: nameIn(names, r.added_by), created_at: r.created_at ?? null,
      business: bizFor(me, bizOut(x, nameIn(names, x.assigned_to), distance, LIST_ADS)),
    });
  }
  if (p) {
    items.sort((i1, i2) => {
      const d1 = i1.business.distance_m, d2 = i2.business.distance_m;
      return d1 === null ? (d2 === null ? 0 : 1) : d2 === null ? -1 : d1 - d2;
    });
  }
  return items;
}
// Every faol b2b_managers row (owners too, any can_plan) with his open items and the items closed today (Tashkent).
async function basketDrivers(): Promise<Row[]> {
  const today = tday(now()), t0 = iso(dayStart(today)), t1 = iso(dayStart(today) + DAY);
  const [mgrs, waiting, done] = await Promise.all([
    db.from("b2b_managers").select("tg_id,name,username,role,can_plan").eq("status", "faol").limit(1000).then((r: Row) => must<Row[]>(r, "drivers") ?? []),
    pages((from, to) => db.from("b2b_basket").select("id,manager_id").eq("status", "kutilmoqda").order("id").range(from, to), "basket waiting"),
    pages((from, to) => db.from("b2b_basket").select("id,manager_id").eq("status", "bajarildi").gte("done_at", t0).lt("done_at", t1).order("id").range(from, to), "basket done"),
  ]);
  const tally = (rows: Row[]) => {
    const m = new Map<number, number>();
    for (const r of rows) m.set(Number(r.manager_id), (m.get(Number(r.manager_id)) ?? 0) + 1);
    return m;
  };
  const w = tally(waiting), d = tally(done);
  return mgrs.map((r) => ({
    tg_id: Number(r.tg_id), name: displayName(r), username: r.username ?? null, can_plan: r.role === "owner" || r.can_plan === true,
    waiting: w.get(Number(r.tg_id)) ?? 0, done_today: d.get(Number(r.tg_id)) ?? 0,
  })).sort((a, b) => a.name.localeCompare(b.name));
}

// 15.1 basket — any. Not a planner: his own basket (manager_id is ignored, like the owner-only filters of §4.2).
// Planner: without manager_id only the drivers (items []), with it that driver's basket and the drivers.
async function aBasket(me: Me, b: Row): Promise<Row> {
  const p = pairOf(b, "global") ?? null;
  if (!isPlanner(me)) return { manager_id: me.id, items: await basketItems(me, me.id, p, true) };
  const driver = b.manager_id === null || b.manager_id === undefined ? null : int(b.manager_id, "manager_id", 1, MAX_ID);
  const [items, drivers] = await Promise.all([driver === null ? Promise.resolve([] as Row[]) : basketItems(me, driver, p, false), basketDrivers()]);
  return { manager_id: driver, items, drivers };
}

// 15.2 basket_add — planner
// Puts one business, already assigned to the driver, into his basket: 'already' (waiting in his basket), 'moved' (it was
// waiting in another driver's basket) or 'added'. A concurrent add, move or close of the same business (the unique
// index: 23505; the conditional move: 0 rows) is read again once.
async function basketPut(me: Me, bid: number, driver: number, note: string | null, nowIso: string): Promise<string> {
  const once = async (): Promise<string> => {
    const cur: Row | null = must(await db.from("b2b_basket").select("id,manager_id").eq("business_id", bid).eq("status", "kutilmoqda").maybeSingle(), "basket item");
    if (cur && Number(cur.manager_id) === driver) return "already";
    if (cur) {
      await updateIf("b2b_basket", { manager_id: driver, updated_at: nowIso }, { id: Number(cur.id), status: "kutilmoqda" }, new HttpError(409, "taken"));
      return "moved";
    }
    await insertRow("b2b_basket", { business_id: bid, manager_id: driver, added_by: me.id, note, status: "kutilmoqda" });
    return "added";
  };
  try {
    return await once();
  } catch (error) {
    if (!((error instanceof DbError && error.code === "23505") || (error instanceof HttpError && error.code === "taken"))) throw error;
    return await once();
  }
}
// The business left its driver (business_assign to someone else, business_release, business_status 'yopiq'): its open
// item is removed (olib_tashlandi), unless it already waits in the basket of keepFor (the new assignee).
async function dropBasketItem(bid: number, keepFor: number | null = null) {
  const cur: Row | null = must(await db.from("b2b_basket").select("id,manager_id").eq("business_id", bid).eq("status", "kutilmoqda").maybeSingle(), "basket item");
  if (cur && (keepFor === null || Number(cur.manager_id) !== keepFor)) {
    await updateRows("b2b_basket", { status: "olib_tashlandi", updated_at: iso(now()) }, { id: Number(cur.id), status: "kutilmoqda" });
  }
}
// One business of basket_add: the checks and the assignment of business_assign (§7.12), then basketPut.
async function basketAddOne(me: Me, bid: number, driver: number, note: string | null, nowIso: string): Promise<{ result: string; biz: Row | null }> {
  const st = await one("b2b_businesses", "id", bid);
  if (!st) return { result: "not_found", biz: null };
  if (st.status === "yopiq") return { result: "closed", biz: st };
  const current = numOrNull(st.assigned_to);
  if (current !== null && current !== driver && !isOwner(me)) return { result: "assigned_other", biz: st }; // an operator re-assigns nothing
  try {
    if (current === null) await claimBiz(st, driver, null, "assign"); // free: b2b_claim_business 'assign', no limit
    else if (current !== driver) await moveBiz(me, st, driver, "assign"); // the owner takes it from another manager
    return { result: await basketPut(me, bid, driver, note, nowIso), biz: st };
  } catch (error) {
    // the business changed hands (409 taken) or was deleted (404) after the read above
    if (error instanceof HttpError && (error.code === "taken" || error.code === "not_found")) {
      return { result: error.code === "taken" ? "assigned_other" : "not_found", biz: st };
    }
    throw error;
  }
}
async function aBasketAdd(me: Me, b: Row): Promise<Row> {
  if (!isPlanner(me)) throw new HttpError(403, "forbidden");
  const driver = int(b.manager_id, "manager_id", 1, MAX_ID);
  const ids = idList(b.business_ids, "business_ids", BASKET_ADD_MAX);
  const note = str(b.note, "note", BASKET_NOTE_MAX, { multiline: true });
  const drv = await mgrRow(driver);
  if (!drv || drv.status !== "faol") return bad("manager_id");
  const nowIso = iso(now());
  const results: Row[] = [], put: Row[] = [];
  for (const id of ids) { // one at a time, in the order sent
    const { result, biz } = await basketAddOne(me, id, driver, note, nowIso);
    results.push({ business_id: id, result });
    if (biz && (result === "added" || result === "moved")) put.push(biz);
  }
  if (put.length && driver !== me.id) await notifyBasket(drv, put, note);
  return { added: results.filter((r) => r.result === "added").length, moved: results.filter((r) => r.result === "moved").length, results };
}

// 15.3 basket_remove — planner. The business stays assigned. Unknown or no longer open id → already.
async function aBasketRemove(me: Me, b: Row): Promise<Row> {
  if (!isPlanner(me)) throw new HttpError(403, "forbidden");
  const id = int(b.id, "id", 1, MAX_ID);
  const item = await one("b2b_basket", "id", id);
  if (!item || item.status !== "kutilmoqda") return { removed: false, already: true };
  // only while it is still open (closed in between → already)
  const rows = await updateRows("b2b_basket", { status: "olib_tashlandi", updated_at: iso(now()) }, { id, status: "kutilmoqda" });
  if (!isDry() && !rows.length) return { removed: false, already: true };
  return { removed: true, already: false };
}

// 15.4 basket_done — the item's driver or a planner (others 403 not_yours). No longer open → already.
async function aBasketDone(me: Me, b: Row): Promise<Row> {
  const id = int(b.id, "id", 1, MAX_ID);
  const item = await one("b2b_basket", "id", id);
  if (!item) throw new HttpError(404, "not_found");
  if (!isPlanner(me) && Number(item.manager_id) !== me.id) throw new HttpError(403, "not_yours");
  if (item.status !== "kutilmoqda") return { done: false, already: true };
  const nowIso = iso(now());
  const rows = await updateRows("b2b_basket", { status: "bajarildi", done_at: nowIso, updated_at: nowIso }, { id, status: "kutilmoqda" });
  if (!isDry() && !rows.length) return { done: false, already: true };
  return { done: true, already: false };
}

// ---------- Telegram ----------
async function tg(method: string, body: Row): Promise<Row> {
  const out = dryOut();
  if (out) {
    out.push({ method, ...body });
    return { ok: true, result: { message_id: out.length } };
  }
  const token = botToken();
  if (!token) return { ok: false, description: "no_token" };
  try {
    const r = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(10000),
    });
    const j = await r.json().catch(() => ({ ok: false, description: `http ${r.status}` }));
    if (!j.ok) console.error("telegram", method, String(j.description ?? "").slice(0, 120));
    return j;
  } catch {
    console.error("telegram failed", method);
    return { ok: false, description: "network" };
  }
}
const send = (chatId: number, text: string, extra: Row = {}) =>
  tg("sendMessage", { chat_id: chatId, text, parse_mode: "HTML", link_preview_options: { is_disabled: true }, ...extra });
const inline = (rows: Row[][]) => ({ reply_markup: { inline_keyboard: rows } });
const webApp = (text: string, query = "") => ({ text, web_app: { url: appLink(query) } });
const contactKeyboard = (lang: Lang) => ({
  reply_markup: { keyboard: [[{ text: L(TX.sendPhone, lang), request_contact: true }]], resize_keyboard: true, one_time_keyboard: true },
});

// Every text the bot writes (API §8–§10), uz / ru.
const TX = {
  openPanel: { uz: "📋 Ish panelini ochish", ru: "📋 Открыть панель" },
  managersBtn: { uz: "👥 Menejerlar", ru: "👥 Менеджеры" },
  openBtn: { uz: "📋 Ochish", ru: "📋 Открыть" },
  meetingsBtn: { uz: "📅 Uchrashuvlar", ru: "📅 Встречи" },
  dealsBtn: { uz: "💼 Bitimlar", ru: "💼 Сделки" },
  statsBtn: { uz: "📊 Statistika", ru: "📊 Статистика" },
  panelBtn: { uz: "📋 Ish paneli", ru: "📋 Панель" },
  mapBtn: { uz: "🗺 Xarita", ru: "🗺 Карта" },
  routeBtn: { uz: "🗺 Marshrut", ru: "🗺 Маршрут" },
  sendPhone: { uz: "📱 Raqamni yuborish", ru: "📱 Отправить номер" },
  pending: { uz: "⏳ So'rovingiz rahbarda. Tasdiqlangach, shu yerga xabar keladi.", ru: "⏳ Ваша заявка у руководителя. Когда её одобрят, здесь придёт сообщение." },
  blocked: { uz: "⛔ Kirish yopilgan. Savollar bo'lsa, rahbarga murojaat qiling.", ru: "⛔ Доступ закрыт. По вопросам обращайтесь к руководителю." },
  welcome: {
    uz: "👋 Assalomu alaykum!\nBu SUPER AYIQ B2B menejerlari uchun ish boti. Kirish uchun rahbar tasdiqlashi kerak.\nPastdagi tugma orqali telefon raqamingizni yuboring — so'rov rahbarga yuboriladi.",
    ru: "👋 Здравствуйте!\nЭто рабочий бот менеджеров SUPER AYIQ B2B. Для входа нужно подтверждение руководителя.\nОтправьте номер телефона кнопкой ниже — заявка уйдёт руководителю.",
  },
  ownContact: { uz: "Iltimos, o'zingizning raqamingizni yuboring — pastdagi tugma orqali.", ru: "Пожалуйста, отправьте свой номер — кнопкой ниже." },
  requestSent: { uz: "✅ So'rovingiz rahbarga yuborildi. Tasdiqlangach, shu yerga xabar keladi.", ru: "✅ Заявка отправлена руководителю. Когда её одобрят, здесь придёт сообщение." },
  approveBtn: { uz: "✅ Tasdiqlash", ru: "✅ Подтвердить" },
  rejectBtn: { uz: "❌ Rad etish", ru: "❌ Отклонить" },
  noAccess: { uz: "Ruxsat yo'q", ru: "Нет доступа" },
  notFound: { uz: "Topilmadi", ru: "Не найдено" },
  alreadyApproved: { uz: "Allaqachon tasdiqlangan", ru: "Уже подтверждён" },
  approvedAnswer: { uz: "✅ Tasdiqlandi", ru: "✅ Подтверждён" },
  rejectedAnswer: { uz: "❌ Rad etildi", ru: "❌ Отклонено" },
  statusIs: { uz: "Holati", ru: "Статус" },
  approvedTail: { uz: "✅ Tasdiqlandi", ru: "✅ Подтверждено" },
  rejectedTail: { uz: "❌ Rad etildi", ru: "❌ Отклонено" },
  rejected: { uz: "Afsuski, so'rovingiz rad etildi.", ru: "К сожалению, ваша заявка отклонена." },
  blockedNotice: { uz: "⛔ Kirishingiz yopildi. Savollar bo'lsa, rahbarga murojaat qiling.", ru: "⛔ Ваш доступ закрыт. По вопросам обращайтесь к руководителю." },
  help: {
    uz: "ℹ️ <b>Yordam</b>\n/start — boshlash\n/bugun — bugungi uchrashuvlar\n/lang — tilni almashtirish\n\nAsosiy ish — «Ish paneli» tugmasi orqali: bizneslar, xarita, uchrashuvlar, bitimlar va profil.",
    ru: "ℹ️ <b>Помощь</b>\n/start — начать\n/bugun — встречи на сегодня\n/lang — сменить язык\n\nОсновная работа — через кнопку «Ish paneli»: бизнесы, карта, встречи, сделки и профиль.",
  },
  noMeetingsToday: { uz: "Bugun uchrashuv yo'q.", ru: "Сегодня встреч нет." },
  langSet: { uz: "Til: O'zbekcha ✅", ru: "Язык: Русский ✅" },
};

// ---------- event messages (API §8.4, §8.6) ----------
async function recipient(id: number): Promise<Row | null> {
  return await mgrRow(id);
}
function joinText(a: Row, lang: Lang): string {
  const name = clean(a.name) || (clean(a.username) ? `@${clean(a.username)}` : `ID ${a.tg_id}`);
  const user = clean(a.name) && clean(a.username) ? ` (@${esc(clean(a.username))})` : "";
  const head = lang === "ru" ? "🆕 <b>Новая заявка менеджера</b>" : "🆕 <b>Yangi menejer so'rovi</b>";
  const ask = lang === "ru" ? "Подтвердить?" : "Tasdiqlaysizmi?";
  return `${head}\n👤 ${esc(name)}${user}\n📱 ${esc(a.phone ?? "—")}\n🆔 ${a.tg_id}\n${ask}`;
}
async function sendApproved(r: Row) {
  const lang = rowLang(r);
  const text = lang === "ru"
    ? `🎉 Руководитель вас подтвердил! Рабочая панель открыта.\nВаша доля: <b>${pctText(r.commission_pct)}%</b> от каждой оплаты.`
    : `🎉 Rahbar sizni tasdiqladi! Endi ish paneli ochiq.\nUlushingiz: har bir to'lovdan <b>${pctText(r.commission_pct)}%</b>.`;
  await send(Number(r.tg_id), text, inline([[webApp(L(TX.openPanel, lang))]]));
}
async function notifyAssigned(to: number, b: Row) {
  const lang = rowLang(await recipient(to));
  const cat = CATEGORY[b.category] ?? CATEGORY.boshqa;
  const head = lang === "ru" ? "📌 Вам назначен бизнес:" : "📌 Sizga yangi biznes biriktirildi:";
  const text = `${head}\n<b>${esc(b.name)}</b> — ${cat.emoji} ${L(cat, lang)}${b.district ? `, ${esc(b.district)}` : ""}${b.address ? `\n${esc(b.address)}` : ""}`;
  await send(to, text, inline([[webApp(L(TX.openBtn, lang), `tab=businesses&business=${b.id}`)]]));
}
async function notifyMeetingSet(to: number, m: Row) {
  const lang = rowLang(await recipient(to));
  const head = lang === "ru" ? "📅 Руководитель назначил вам встречу:" : "📅 Rahbar sizga uchrashuv belgiladi:";
  const text = `${head}\n<b>${esc(m.business?.name)}</b>\n🕐 ${ddmmhhmm(Date.parse(m.starts_at))}${m.place ? `\n📍 ${esc(m.place)}` : ""}`;
  await send(to, text, inline([[webApp(L(TX.openBtn, lang), `tab=meetings&meeting=${m.id}`)]]));
}
async function notifyDealPaid(to: number, d: Row) {
  const lang = rowLang(await recipient(to));
  const money = lang === "ru" ? "сум" : "so'm";
  const text = lang === "ru"
    ? `💰 <b>Оплата подтверждена!</b>\n${esc(d.business?.name)} — ${som(d.paid_amount)} ${money}\nВаша доля (${pctText(d.commission_pct)}%): <b>${som(d.commission_earned)} ${money}</b>`
    : `💰 <b>To'lov tasdiqlandi!</b>\n${esc(d.business?.name)} — ${som(d.paid_amount)} ${money}\nSizning ulushingiz (${pctText(d.commission_pct)}%): <b>${som(d.commission_earned)} ${money}</b>`;
  await send(to, text, inline([[webApp(L(TX.dealsBtn, lang), `tab=deals&deal=${d.id}`)]]));
}
// API §15 `basket`: one message per basket_add to the driver (not de-duplicated, like §8.6): how many were added or moved
// into his basket, the first 5 of them, the planner's note. The button opens his basket.
async function notifyBasket(to: Row, list: Row[], note: string | null) {
  const lang = rowLang(to), n = list.length;
  const head = lang === "ru" ? `🧺 В вашу корзину добавлено бизнесов: ${n}` : `🧺 Savatingizga ${n} ta biznes qo'shildi`;
  const lines = list.slice(0, 5).map((b) => {
    const cat = CATEGORY[b.category] ?? CATEGORY.boshqa;
    return `${cat.emoji} <b>${esc(b.name)}</b>${b.district ? `, ${esc(b.district)}` : ""}`;
  });
  if (n > 5) lines.push("…");
  const text = `${head}\n${lines.join("\n")}${note ? `\n\n📝 ${esc(note)}` : ""}`;
  await send(Number(to.tg_id), text, inline([[webApp(L(TX.panelBtn, lang), "tab=businesses&basket=1")]]));
}

// ---------- the webhook (API §8) ----------
type Who = { id: number; from: Row; owner: boolean; row: Row | null; lang: Lang };
async function whoFor(from: Row): Promise<Who> {
  const id = Number(from.id);
  const [staff, found] = await Promise.all([staffOwner(id), mgrRow(id)]);
  const row = staff ? await ensureOwnerRow(id, from, staff, found) : found && found.role === "owner" ? await demoteStaleOwner(id, found) : found;
  return { id, from, owner: !!staff, row, lang: row ? rowLang(row) : tgLang(from) };
}
const isActive = (w: Who) => w.owner || w.row?.status === "faol";
const whoName = (w: Who) => (w.row ? displayName(w.row) : clean(w.from.first_name) || `ID ${w.id}`);

async function webhookDoor(req: Request, internal: boolean): Promise<Response> {
  const token = botToken();
  if (!token && !(internal && isDry())) throw new HttpError(503, "bot_token_missing");
  if (!internal) {
    const got = req.headers.get("x-telegram-bot-api-secret-token") ?? "";
    if (!constEq(got, await sha256Hex(`b2b-bot-webhook:${token}`))) throw new HttpError(403, "forbidden");
  }
  const update = await req.json().catch(() => null);
  const out = dryOut();
  if (update && typeof update === "object") {
    try {
      await onUpdate(update);
    } catch (error) {
      console.error("update failed", String(error).slice(0, 200));
      out?.push({ error: String(error).slice(0, 300) });
    }
  }
  return json(out ? { ok: true, out } : { ok: true });
}
async function onUpdate(u: Row) {
  if (u.callback_query) return await onCallback(u.callback_query);
  const m = u.message;
  if (!m?.from || m.chat?.type !== "private" || m.from.is_bot) return;
  const who = await whoFor(m.from);
  const text = typeof m.text === "string" ? m.text.trim() : "";
  const cmd = text.startsWith("/") ? text.split(/\s+/)[0].split("@")[0].toLowerCase() : "";
  if (m.contact) return await onContact(who, m);
  if (cmd === "/start") return await sendStart(who);
  if (cmd === "/help") return await send(who.id, L(TX.help, who.lang));
  if (cmd === "/lang") {
    return await send(who.id, "Tilni tanlang / Выберите язык", inline([[{ text: "🇺🇿 O'zbekcha", callback_data: "lang:uz" }, { text: "🇷🇺 Русский", callback_data: "lang:ru" }]]));
  }
  if (cmd === "/bugun" && isActive(who)) return await sendToday(who);
  if (isActive(who) && cmd !== "/bugun") return await send(who.id, L(TX.help, who.lang));
  return await sendStart(who);
}
async function meetingsTodayCount(manager: number): Promise<number> {
  const today = tday(now());
  return await countOf(counter("b2b_meetings").eq("manager_id", manager).gte("starts_at", iso(dayStart(today))).lt("starts_at", iso(dayStart(today) + DAY)).neq("status", "bekor"), "today");
}
async function sendStart(w: Who) {
  const lang = w.lang, name = esc(whoName(w));
  if (w.owner) {
    const pending = await countOf(counter("b2b_managers").eq("status", "kutilmoqda"), "pending");
    const text = lang === "ru"
      ? `👋 Здравствуйте, ${name}!\nВы вошли как <b>руководитель</b>. В рабочей панели видны все бизнесы, менеджеры, встречи и сделки.${pending > 0 ? `\n⏳ Ждут подтверждения: <b>${pending}</b>` : ""}`
      : `👋 Assalomu alaykum, ${name}!\nSiz <b>rahbar</b> sifatida kirdingiz. Ish panelida barcha bizneslar, menejerlar, uchrashuvlar va bitimlar ko'rinadi.${pending > 0 ? `\n⏳ Tasdiqlashni kutayotgan menejerlar: <b>${pending}</b>` : ""}`;
    const rows: Row[][] = [[webApp(L(TX.openPanel, lang))]];
    if (pending > 0) rows.push([webApp(L(TX.managersBtn, lang), "tab=managers")]);
    return await send(w.id, text, inline(rows));
  }
  const st = w.row?.status;
  if (st === "faol") {
    const m = await meetingsTodayCount(w.id);
    const text = lang === "ru"
      ? `👋 Привет, ${name}!\nВстреч сегодня: <b>${m}</b>.\nВ рабочей панели — новые бизнесы, карта и ваши сделки.`
      : `👋 Salom, ${name}!\nBugun: <b>${m}</b> ta uchrashuv.\nIsh panelida yangi ochilgan bizneslar, xarita va bitimlaringiz bor.`;
    return await send(w.id, text, inline([[webApp(L(TX.openPanel, lang))]]));
  }
  if (st === "kutilmoqda" && w.row?.phone) return await send(w.id, L(TX.pending, lang));
  if (st === "bloklangan") return await send(w.id, L(TX.blocked, lang));
  return await send(w.id, L(TX.welcome, lang), contactKeyboard(lang));
}
// A loose phone for the join request: +998XXXXXXXXX when it is Uzbek, else the raw digits.
function contactPhone(raw: unknown): string | null {
  const d = String(raw ?? "").replace(/\D/g, "");
  if (!d) return null;
  if (d.length === 9) return `+998${d}`;
  if (d.length === 12 && d.startsWith("998")) return `+${d}`;
  return d.slice(0, 20);
}
async function onContact(w: Who, m: Row) {
  if (isActive(w)) return await send(w.id, L(TX.help, w.lang));
  if (w.row?.status === "bloklangan") return await sendStart(w);
  const c = m.contact ?? {};
  if (Number(c.user_id) !== w.id) return await send(w.id, L(TX.ownContact, w.lang), contactKeyboard(w.lang));
  const values = { name: tgName(m.from) || null, username: m.from.username ? clean(m.from.username).slice(0, 64) : null, phone: contactPhone(c.phone_number) };
  if (w.row) await updateRows("b2b_managers", values, { tg_id: w.id });
  else {
    const s = await loadSettings();
    await insertRow("b2b_managers", { tg_id: w.id, ...values, role: "manager", status: "kutilmoqda", lang: w.lang, commission_pct: s.default_commission_pct });
  }
  await send(w.id, L(TX.requestSent, w.lang), { reply_markup: { remove_keyboard: true } });
  const applicant = { tg_id: w.id, ...values };
  const today = tday(now());
  for (const owner of await ownerIds()) {
    if (owner === w.id) continue;
    const lang = rowLang(await recipient(owner));
    await notifyOnce("join_request", String(w.id), owner, today, () => send(owner, joinText(applicant, lang), inline([[
      { text: L(TX.approveBtn, lang), callback_data: `mgr:ok:${w.id}` },
      { text: L(TX.rejectBtn, lang), callback_data: `mgr:no:${w.id}` },
    ]])));
  }
}
async function sendToday(w: Who) {
  const nowMs = now(), today = tday(nowMs), lang = w.lang;
  let q: any = db.from("b2b_meetings").select("*").gte("starts_at", iso(dayStart(today))).lt("starts_at", iso(dayStart(today) + DAY)).neq("status", "bekor");
  if (!w.owner) q = q.eq("manager_id", w.id);
  const rows: Row[] = must(await q.order("starts_at").order("id").limit(30), "today") ?? [];
  const { biz, names } = await refsOf(rows);
  const head = lang === "ru" ? `📅 <b>Встречи на сегодня</b> (${dayMonth(nowMs, lang)})` : `📅 <b>Bugungi uchrashuvlar</b> (${dayMonth(nowMs, lang)})`;
  const lines = rows.map((m) => {
    const b = biz.get(Number(m.business_id)) ?? {};
    const where = m.place || b.address;
    return `🕐 ${hhmm(Date.parse(m.starts_at))} — <b>${esc(b.name ?? `#${m.business_id}`)}</b>${b.district ? `, ${esc(b.district)}` : ""}`
      + (w.owner ? ` — ${esc(nameIn(names, m.manager_id))}` : "")
      + (where ? `\n   📍 ${esc(where)}` : "") + (b.phone ? ` · 📞 ${esc(b.phone)}` : "")
      + (m.status !== "rejada" ? ` (${L(MEETING_LABEL[m.status] ?? { uz: m.status, ru: m.status }, lang)})` : "");
  });
  const text = `${head}\n\n${lines.length ? fitLines(lines, 3600).join("\n") : L(TX.noMeetingsToday, lang)}`;
  await send(w.id, text, inline([[webApp(L(TX.meetingsBtn, lang), "tab=meetings")]]));
}
const answer = (id: unknown, text: string, alert: boolean) =>
  tg("answerCallbackQuery", { callback_query_id: id, ...(text ? { text } : {}), ...(alert ? { show_alert: true } : {}) });
async function onCallback(q: Row) {
  if (!q?.from?.id) return;
  const w = await whoFor(q.from);
  const data = String(q.data ?? "");
  const mg = /^mgr:(ok|no):(\d{1,16})$/.exec(data);
  if (mg) {
    if (!w.owner) return await answer(q.id, L(TX.noAccess, w.lang), true);
    const target = Number(mg[2]);
    const row = await mgrRow(target);
    if (!row) return await answer(q.id, L(TX.notFound, w.lang), true);
    if (mg[1] === "ok") {
      if (row.status === "faol") return await answer(q.id, L(TX.alreadyApproved, w.lang), true);
      const nowIso = iso(now());
      await updateRows("b2b_managers", { status: "faol", approved_at: nowIso, approved_by: w.id }, { tg_id: target });
      const fresh = { ...row, status: "faol", approved_at: nowIso, approved_by: w.id };
      await sendApproved(fresh);
      await editJoinCopies(fresh, true, whoName(w));
      return await answer(q.id, L(TX.approvedAnswer, w.lang), false);
    }
    if (row.status !== "kutilmoqda") return await answer(q.id, `${L(TX.statusIs, w.lang)}: ${L(MGR_LABEL[row.status] ?? { uz: row.status, ru: row.status }, w.lang)}`, true);
    await updateRows("b2b_managers", { status: "bloklangan" }, { tg_id: target });
    await send(target, L(TX.rejected, rowLang(row)));
    await editJoinCopies({ ...row, status: "bloklangan" }, false, whoName(w));
    return await answer(q.id, L(TX.rejectedAnswer, w.lang), false);
  }
  const lg = /^lang:(uz|ru)$/.exec(data);
  if (lg) {
    const lang = lg[1] as Lang;
    if (w.row) await updateRows("b2b_managers", { lang }, { tg_id: w.id });
    if (q.message?.chat?.id && q.message?.message_id) {
      await tg("editMessageText", { chat_id: q.message.chat.id, message_id: q.message.message_id, text: L(TX.langSet, lang) });
    }
    return await answer(q.id, "✅", false);
  }
  return await answer(q.id, "", false);
}
// After an owner decided (bot button or the app's manager_save), every stored copy of that join request loses its
// buttons and says who decided (best effort).
async function editJoinCopies(applicant: Row, approved: boolean, by: string) {
  const rows: Row[] = must(await db.from("b2b_notifications").select("id,tg_id,message_id").eq("kind", "join_request").eq("ref", String(applicant.tg_id)), "join copies") ?? [];
  const when = ddmmhhmm(now());
  for (const r of rows) {
    if (r.message_id === null || r.message_id === undefined) continue;
    const lang = rowLang(await recipient(Number(r.tg_id)));
    const tail = `\n\n${L(approved ? TX.approvedTail : TX.rejectedTail, lang)}: ${esc(by)}, ${when}`;
    await tg("editMessageText", {
      chat_id: Number(r.tg_id), message_id: Number(r.message_id), text: joinText(applicant, lang) + tail, parse_mode: "HTML",
      link_preview_options: { is_disabled: true },
    });
  }
}

// ---------- notifications sent once (b2b_notifications: insert FIRST, the unique key makes it once-only) ----------
async function notifyOnce(kind: string, ref: string, tgId: number, day: string, make: () => Promise<Row>): Promise<boolean> {
  const out = dryOut();
  if (out) { // dry: only look whether it was done
    const r = await db.from("b2b_notifications").select("id").eq("kind", kind).eq("ref", ref).eq("tg_id", tgId).eq("day", day).limit(1);
    if ((must<Row[]>(r, "notifications") ?? []).length) return false;
    out.push({ method: "db", op: "insert", table: "b2b_notifications", values: { kind, ref, tg_id: tgId, day } });
    await make();
    return true;
  }
  const ins: Row = await db.from("b2b_notifications").insert({ kind, ref, tg_id: tgId, day }).select("id").single();
  if (ins.error) {
    if (ins.error.code === "23505") return false; // already done
    throw dbErr("notifications", ins.error);
  }
  const r = await make();
  const patch = r?.ok ? { message_id: Number(r.result?.message_id) || null } : { ok: false, error: String(r?.description ?? "send failed").slice(0, 300) };
  const upd: Row = await db.from("b2b_notifications").update(patch).eq("id", ins.data.id);
  if (upd.error) console.error("notification update failed", upd.error.code);
  return true;
}
async function alreadySent(kind: string, ref: string, tgId: number, day: string): Promise<boolean> {
  const r = await db.from("b2b_notifications").select("id").eq("kind", kind).eq("ref", ref).eq("tg_id", tgId).eq("day", day).limit(1);
  return (must<Row[]>(r, "notifications") ?? []).length > 0;
}

// ---------- ?setup (API §9) ----------
async function setupDoor(url: URL, internal: boolean): Promise<Response> {
  if (!internal) throw new HttpError(403, "forbidden");
  const token = botToken();
  if (!token) throw new HttpError(503, "bot_token_missing");
  const mode = url.searchParams.get("setup") ?? "";
  const me = await tg("getMe", {});
  const info = await tg("getWebhookInfo", {});
  if (!me.ok) throw new HttpError(502, "telegram", { message: String(me.description ?? "getMe failed").slice(0, 200) });
  if (!isDry()) {
    must(await db.from("b2b_settings").upsert({ key: "bot", value: { username: me.result?.username ?? null, name: me.result?.first_name ?? null } }, { onConflict: "key" }), "bot setting");
  }
  const hook = String(info.result?.url ?? "");
  const res: Row = {
    ok: true, username: me.result?.username ?? null, webhook: hook || null, webhook_ok: hook === FN_URL,
    pending: info.result?.pending_update_count ?? null, last_error: info.result?.last_error_message ?? null, applied: null, deleted: null,
  };
  if (mode === "1") {
    const set = await tg("setWebhook", { url: FN_URL, secret_token: await sha256Hex(`b2b-bot-webhook:${token}`), allowed_updates: ["message", "callback_query"], max_connections: 20 });
    const c1 = await tg("setMyCommands", { commands: [{ command: "start", description: "Boshlash" }, { command: "bugun", description: "Bugungi uchrashuvlar" }, { command: "help", description: "Yordam" }, { command: "lang", description: "Til / Язык" }] });
    const c2 = await tg("setMyCommands", { language_code: "ru", commands: [{ command: "start", description: "Начать" }, { command: "bugun", description: "Встречи на сегодня" }, { command: "help", description: "Помощь" }, { command: "lang", description: "Язык / Til" }] });
    const menu = await tg("setChatMenuButton", { menu_button: { type: "web_app", text: "Ish paneli", web_app: { url: APP_URL } } });
    const d1 = await tg("setMyDescription", { description: "Farg'ona bo'ylab yangi ochilgan bizneslar, xarita, uchrashuvlar va bitimlar. Faqat rahbar tasdiqlagan menejerlar uchun. Boshlash uchun /start bosing." });
    const d2 = await tg("setMyDescription", { language_code: "ru", description: "Новые бизнесы Ферганы, карта, встречи и сделки. Только для менеджеров, одобренных руководителем. Нажмите /start, чтобы начать." });
    const s1 = await tg("setMyShortDescription", { short_description: "SUPER AYIQ B2B — menejerlar uchun ish paneli: bizneslar, uchrashuvlar, bitimlar." });
    const s2 = await tg("setMyShortDescription", { language_code: "ru", short_description: "SUPER AYIQ B2B — рабочая панель менеджеров: бизнесы, встречи, сделки." });
    res.applied = { setWebhook: !!set.ok, commands: !!(c1.ok && c2.ok), menu: !!menu.ok, descriptions: !!(d1.ok && d2.ok && s1.ok && s2.ok) };
    if (set.ok) {
      res.webhook = FN_URL;
      res.webhook_ok = true;
    }
  } else if (mode === "0") {
    const del = await tg("deleteWebhook", { drop_pending_updates: false });
    res.deleted = !!del.ok;
    if (del.ok) {
      res.webhook = null;
      res.webhook_ok = false;
    }
  }
  const out = dryOut();
  return json({ ...res, ...(out ? { out } : {}) });
}

// ---------- ?tick (API §10) ----------
const minutesOf = (hm: string) => Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3, 5));
// The digest window: the configured weekdays, [time, time + 2 h) Tashkent.
function inWindow(nowMs: number, d: Digest, at: string): boolean {
  if (!d.enabled) return false;
  const t = local(nowMs);
  const weekday = t.getUTCDay() || 7; // ISO: Monday = 1 … Sunday = 7
  if (!d.days.includes(weekday)) return false;
  const m = t.getUTCHours() * 60 + t.getUTCMinutes(), start = minutesOf(at);
  return m >= start && m < start + 120;
}
async function tickDoor(req: Request, internal: boolean): Promise<Response> {
  if (!internal) throw new HttpError(403, "forbidden");
  const dry = isDry();
  if (!botToken() && !dry) return json({ ok: true, skipped: "bot_token_missing" });
  const body = await req.json().catch(() => ({}));
  const nowMs = dry && body && Number.isFinite(Date.parse(String(body.now ?? ""))) ? Date.parse(String(body.now)) : now();
  const s = await loadSettings();
  const res: Row = { ok: true, reminders: 0, morning: 0, evening: 0 };
  const errors: string[] = [];
  for (const [key, job] of [["reminders", tickReminders], ["morning", tickMorning], ["evening", tickEvening]] as [string, (n: number, s: Settings) => Promise<number>][]) {
    try {
      res[key] = await job(nowMs, s);
    } catch (error) {
      console.error("tick", key, String(error).slice(0, 200));
      errors.push(`${key}: ${String(error).slice(0, 200)}`);
    }
  }
  if (errors.length) res.errors = errors;
  const out = dryOut();
  return json({ ...res, ...(out ? { out } : {}) });
}
async function tickReminders(nowMs: number, s: Settings): Promise<number> {
  const rows: Row[] = must(await db.from("b2b_meetings").select("*").eq("status", "rejada").gt("starts_at", iso(nowMs))
    .lte("starts_at", iso(nowMs + s.reminder_minutes * MIN)).order("starts_at").order("id").limit(500), "reminders") ?? [];
  if (!rows.length) return 0;
  const mgrs = new Map<number, Row>();
  for (const r of must<Row[]>(await db.from("b2b_managers").select("*").in("tg_id", uniqIds(rows.map((m) => m.manager_id))), "managers") ?? []) mgrs.set(Number(r.tg_id), r);
  const { biz } = await refsOf(rows);
  let n = 0;
  for (const m of rows) {
    const mgr = mgrs.get(Number(m.manager_id));
    if (!mgr || mgr.status !== "faol") continue;
    const start = Date.parse(m.starts_at), lang = rowLang(mgr), b = biz.get(Number(m.business_id)) ?? {};
    const inMin = Math.ceil((start - nowMs) / MIN), dur = Number(m.duration_min) || 30;
    const where = m.place || b.address || b.landmark;
    const text = (lang === "ru" ? `⏰ <b>Встреча через ${inMin} мин</b>` : `⏰ <b>${inMin} daqiqadan keyin uchrashuv</b>`)
      + `\n🏢 <b>${esc(b.name ?? `#${m.business_id}`)}</b>\n🕐 ${hhmm(start)} · ${dur} ${lang === "ru" ? "мин" : "daq"}`
      + (where ? `\n📍 ${esc(where)}` : "") + (b.phone ? `\n📞 ${esc(b.phone)}` : "") + (m.purpose ? `\n🎯 ${esc(m.purpose)}` : "");
    const buttons: Row[] = [webApp(L(TX.openBtn, lang), `tab=meetings&meeting=${m.id}`)];
    if (b.lat !== null && b.lat !== undefined && b.lon !== null && b.lon !== undefined) buttons.push({ text: L(TX.routeBtn, lang), url: routeLink(b.lat, b.lon) });
    const ref = `${m.id}:${Math.floor(start / 1000)}`;
    if (await notifyOnce("reminder", ref, Number(m.manager_id), tday(start), () => send(Number(m.manager_id), text, inline([buttons])))) n++;
  }
  return n;
}
async function tickMorning(nowMs: number, s: Settings): Promise<number> {
  if (!inWindow(nowMs, s.digest, s.digest.morning)) return 0;
  const today = tday(nowMs);
  const mgrs: Row[] = must(await db.from("b2b_managers").select("*").eq("role", "manager").eq("status", "faol").limit(1000), "managers") ?? [];
  let n = 0;
  for (const mg of mgrs) {
    const id = Number(mg.tg_id);
    if (await alreadySent("morning", today, id, today)) continue;
    const text = await morningText(mg, nowMs, s);
    const lang = rowLang(mg);
    if (await notifyOnce("morning", today, id, today, () => send(id, text, inline([[webApp(L(TX.panelBtn, lang)), webApp(L(TX.mapBtn, lang), "tab=map")]])))) n++;
  }
  return n;
}
async function morningText(mg: Row, nowMs: number, s: Settings): Promise<string> {
  const id = Number(mg.tg_id), lang = rowLang(mg), today = tday(nowMs);
  const fromLast = mg.last_lat !== null && mg.last_lat !== undefined && mg.last_lon !== null && mg.last_lon !== undefined
    && !!mg.last_loc_at && nowMs - Date.parse(mg.last_loc_at) <= 7 * DAY;
  const ref = fromLast ? { lat: Number(mg.last_lat), lon: Number(mg.last_lon) } : s.center;
  const args = {
    p_viewer: id, p_is_owner: false, p_q: null, p_categories: null, p_districts: null, p_statuses: ["yangi", "rejada"], p_fresh_days: 90,
    p_mine: false, p_free: true, p_assigned_to: null, p_has_phone: false, p_lat: ref.lat, p_lon: ref.lon, p_max_distance_m: 10000,
    p_geo_only: true, p_sort: "priority", p_limit: 5, p_offset: 0,
  };
  let list: Row[] = (await rpcRead("b2b_list_businesses", args)) ?? [];
  if (list.length < 5) list = (await rpcRead("b2b_list_businesses", { ...args, p_max_distance_m: null })) ?? [];
  const meetings: Row[] = must(await db.from("b2b_meetings").select("*").eq("manager_id", id).gte("starts_at", iso(dayStart(today)))
    .lt("starts_at", iso(dayStart(today) + DAY)).neq("status", "bekor").order("starts_at").order("id").limit(30), "morning meetings") ?? [];
  const { biz } = await refsOf(meetings);
  const mLines = fitLines(meetings.map((m) => `🕐 ${hhmm(Date.parse(m.starts_at))} — ${esc(biz.get(Number(m.business_id))?.name ?? `#${m.business_id}`)}`), 2000);
  const km = lang === "ru" ? "км" : "km";
  const bLines = list.map((b, i) => `${i + 1}. ${(CATEGORY[b.category] ?? CATEGORY.boshqa).emoji} <b>${esc(b.name)}</b>${b.district ? ` — ${esc(b.district)}` : ""}`
    + ` · ${(Number(b.distance_m) / 1000).toFixed(1)} ${km} · ⭐ ${Number(b.score) || 0}`);
  const name = esc(displayName(mg));
  if (lang === "ru") {
    return `☀️ <b>Доброе утро, ${name}!</b>\n\n📅 <b>Встречи сегодня: ${meetings.length}</b>\n${mLines.length ? mLines.join("\n") : "Сегодня встреч нет — время для новых бизнесов!"}`
      + `\n\n🔥 <b>Новые бизнесы рядом</b> ${fromLast ? "(от вашего последнего местоположения)" : "(от центра города)"}\n${bLines.length ? bLines.join("\n") : "Пока нет новых свободных бизнесов."}`;
  }
  return `☀️ <b>Xayrli tong, ${name}!</b>\n\n📅 <b>Bugungi uchrashuvlar: ${meetings.length}</b>\n${mLines.length ? mLines.join("\n") : "Bugun uchrashuv yo'q — yangi bizneslarga boring!"}`
    + `\n\n🔥 <b>Yaqin atrofdagi yangi bizneslar</b> ${fromLast ? "(oxirgi joylashuvingizdan)" : "(shahar markazidan)"}\n${bLines.length ? bLines.join("\n") : "Hozircha yangi bo'sh biznes yo'q."}`;
}
async function tickEvening(nowMs: number, s: Settings): Promise<number> {
  if (!inWindow(nowMs, s.digest, s.digest.evening)) return 0;
  const owners = await ownerIds();
  if (!owners.length) return 0;
  const today = tday(nowMs);
  const todo: number[] = [];
  for (const o of owners) if (!(await alreadySent("evening", today, o, today))) todo.push(o);
  if (!todo.length) return 0;
  const [rows, mgrs, pending] = await Promise.all([
    rpcRead("b2b_stats", { p_now: iso(nowMs), p_manager: null }) as Promise<Row[]>,
    db.from("b2b_managers").select("*").eq("role", "manager").eq("status", "faol").limit(1000).then((r: Row) => must<Row[]>(r, "managers") ?? []),
    countOf(counter("b2b_managers").eq("status", "kutilmoqda"), "pending"),
  ]);
  const byId = new Map<number, Row>();
  for (const r of rows ?? []) if (r.period === "today") byId.set(Number(r.manager_id), r);
  const team = mgrs.map((m) => ({ name: displayName(m), c: { ...zeroCounters(), ...Object.fromEntries(COUNTER_KEYS.map((k) => [k, Number(byId.get(Number(m.tg_id))?.[k]) || 0])) } }))
    .sort((a, b) => b.c.revenue - a.c.revenue || b.c.visits - a.c.visits || a.name.localeCompare(b.name));
  const total = zeroCounters();
  for (const t of team) addCounters(total, t.c);
  let n = 0;
  for (const o of todo) {
    const lang = rowLang(await recipient(o));
    const line = (c: Row) => lang === "ru"
      ? `визиты ${c.visits} · звонки ${c.calls} · встречи ${c.meetings_held} · новые сделки ${c.deals_new} · оплаты ${c.deals_won}${c.revenue > 0 ? ` (${som(c.revenue)} сум)` : ""}`
      : `tashrif ${c.visits} · qo'ng'iroq ${c.calls} · uchrashuv ${c.meetings_held} · yangi bitim ${c.deals_new} · to'lov ${c.deals_won}${c.revenue > 0 ? ` (${som(c.revenue)} so'm)` : ""}`;
    const per = team.length ? fitLines(team.map((t) => `👤 <b>${esc(t.name)}</b>: ${line(t.c)}`), 3200).join("\n") : lang === "ru" ? "Активных менеджеров пока нет." : "Hali faol menejer yo'q.";
    const text = lang === "ru"
      ? `🌙 <b>Итоги дня</b> (${dayMonth(nowMs, lang)})\n\n${per}\n\n<b>Итого:</b> ${line(total)}${pending > 0 ? `\n⏳ Ждут подтверждения: ${pending}` : ""}`
      : `🌙 <b>Bugungi natijalar</b> (${dayMonth(nowMs, lang)})\n\n${per}\n\n<b>Jami:</b> ${line(total)}${pending > 0 ? `\n⏳ Tasdiq kutayotganlar: ${pending}` : ""}`;
    if (await notifyOnce("evening", today, o, today, () => send(o, text, inline([[webApp(L(TX.statsBtn, lang), "tab=profile")]])))) n++;
  }
  return n;
}

// ---------- serve ----------
Deno.serve(async (req: Request) => {
  const url = new URL(req.url);
  const origin = req.headers.get("origin") ?? "";
  if (req.method === "OPTIONS") {
    return ORIGINS.has(origin) ? new Response(null, { status: 204, headers: preflight(origin) }) : new Response(null, { status: 403, headers: { "Vary": "Origin" } });
  }
  if (req.method !== "POST") return json({ ok: false, error: "method" }, 405, origin);
  let internal = false;
  try {
    internal = await isInternal(req);
  } catch (error) {
    console.error("internal check failed", String(error).slice(0, 120));
  }
  const ctx: Ctx = { out: internal && req.headers.get("x-selftest-dry") === "1" ? [] : null, internal };
  return await store.run(ctx, () => route(req, url, origin, internal));
});
async function route(req: Request, url: URL, origin: string, internal: boolean): Promise<Response> {
  try {
    if (url.searchParams.has("tick")) return await tickDoor(req, internal);
    if (url.searchParams.has("setup")) return await setupDoor(url, internal);
    const parts = url.pathname.split("/").filter(Boolean);
    const apiAt = parts.indexOf("api");
    if (apiAt >= 0) return await apiDoor(req, parts[apiAt + 1] ?? "", origin, internal);
    return await webhookDoor(req, internal);
  } catch (error) {
    if (error instanceof HttpError) return json({ ok: false, error: error.code, ...error.extra }, error.status, origin);
    console.error("b2b-bot failed", String(error).slice(0, 200));
    return json({ ok: false, error: "server", ...(internal ? { detail: String((error as Error)?.message ?? error).slice(0, 300) } : {}) }, 500, origin);
  }
}
