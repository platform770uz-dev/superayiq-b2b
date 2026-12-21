/* SUPER AYIQ B2B — the driver-manager's work panel (Telegram Mini App, no build step).
   Contract: docs/API.md (POST <fn>/api/<action>, header x-telegram-init-data). Texts: i18n.js (uz default + ru).
   Local preview on made-up data: ?mock (manager), ?mock=owner, ?mock=operator (manager with the basket right), ?mock=empty
   (+ &lang=ru, &theme=dark, &screen=<name>). The visit basket «Savat»: docs/BASKET_CONTRACT.md. */
(() => {
  'use strict';
  const I = window.B2B_I18N;
  const tg = window.Telegram && window.Telegram.WebApp;
  const INIT = tg && tg.initData ? tg.initData : '';
  const IN_TG = !!INIT;
  const Q = new URLSearchParams(location.search);
  const MOCK = Q.has('mock');
  const MOCK_AS = (Q.get('mock') || '').toLowerCase();
  const SCREEN = Q.get('screen') || '';
  const VERSION = '1.3.0';
  const API = 'https://uzivivmrixstxjvzkksz.supabase.co/functions/v1/b2b-bot/api/';
  // Leaflet 1.9.4 dist files with the SRI hashes published on leafletjs.com; the cdnjs fallback serves the same files
  const LEAFLET = {
    js: 'sha256-20nQCchB9co0qIjJZRGuk2/Z9VM+kNiyxNV1lvTlZBo=', css: 'sha256-p4NxAoJBhIIN+hmNHrzRCf9tD/miZyoHS5obTRR9BMY=',
    src: [['https://unpkg.com/leaflet@1.9.4/dist/leaflet.js', 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css'],
      ['https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.js', 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.css']],
  };
  const TILES = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
  const OSM_ATTR = '<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap</a>';
  const CENTER = { lat: 40.3842, lon: 71.7843 };
  const MIN = 60000, HOUR = 3600000, DAY = 86400000, TZ = 5 * HOUR;
  const PAGE = 30;
  const STATUSES = ['yangi', 'rejada', 'boglanildi', 'uchrashuv', 'muzokara', 'mijoz', 'rad', 'yopiq'];
  const STAGES = ['yangi', 'taklif', 'kelishildi', 'tolandi', 'yoqotildi'];
  const OPEN = ['yangi', 'taklif', 'kelishildi'];
  const OUTCOMES = ['qiziqdi', 'keyinroq', 'rad', 'egasi_yoq', 'yopiq'];
  const CATS = Object.keys(I.CAT);
  const DISTRICTS = Object.keys(I.DISTRICT);
  const SORTS = ['priority', 'fresh', 'near', 'recent_activity'];
  const FRESH_OPTS = [7, 30, 90, 180, 365];
  const OPENED_BASIS = ['opening_post', 'registry_date', 'osm_tag', 'manual'];
  const KEY = MOCK ? 'b2b.mock.' : 'b2b.';
  // whose offline cache this is: the cache is ignored for another Telegram account on the same device
  const UID = String((IN_TG && tg.initDataUnsafe && tg.initDataUnsafe.user && tg.initDataUnsafe.user.id) || (MOCK ? 'mock-' + (Q.get('mock') || 'manager') : ''));

  // ---------- small helpers ----------
  const $ = (id) => document.getElementById(id);
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const pad = (n) => String(n).padStart(2, '0');
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const isId = (v) => /^\d{1,15}$/.test(String(v || ''));
  const store = {
    get(k, def) { try { const v = localStorage.getItem(KEY + k); return v == null ? def : JSON.parse(v); } catch (e) { return def; } },
    set(k, v) { try { localStorage.setItem(KEY + k, JSON.stringify(v)); } catch (e) { /* private mode */ } },
    del(k) { try { localStorage.removeItem(KEY + k); } catch (e) { /* private mode */ } },
    // the offline cache (me, list) carries the user id and is read back only for the same user
    mine(k) { const v = this.get(k, null); return v && UID && v.uid === UID ? v.data : null; },
    keep(k, data) { if (UID) this.set(k, { uid: UID, data }); },
  };
  function loadScript(src) {
    return new Promise((ok, fail) => { const s = document.createElement('script'); s.src = src; s.onload = () => ok(); s.onerror = () => fail(new Error(src)); document.head.appendChild(s); });
  }

  // ---------- state ----------
  const S = {
    me: null, settings: null, counts: null, facets: null, today: '', skew: 0,
    tab: 'biz', sheets: [], scroll: {}, offline: false, booted: false, fromCache: false,
    f: blankFilters(),
    list: { items: [], total: 0, loading: false, done: false, err: null, seq: 0, cachedAt: 0, dirty: true, near: '' },
    geo: null, geoDenied: false,
    meet: { range: 'today', data: null, loading: false, manager: null, seq: 0 },
    deals: { stage: '', data: null, loading: false, manager: null, seq: 0 },
    prof: { period: 'today', stats: null, loading: false },
    mgrs: null, pendingCall: null, callLog: null, lastRefresh: 0,
  };
  function blankFilters() { return { q: '', category: [], district: [], status: [], fresh_days: null, ad_days: null, signal: null, mine: false, free: false, assigned_to: null, has_phone: false, sort: 'priority' }; }
  const isOwner = () => !!(S.me && S.me.role === 'owner');
  let M = null; // the mock API

  // ---------- language ----------
  let LANG = 'uz';
  const li = () => (LANG === 'ru' ? 1 : 0);
  function pluralRu(n, forms) {
    const a = Math.abs(Number(n)) % 100, b = a % 10;
    if (a > 10 && a < 20) return forms[2];
    if (b > 1 && b < 5) return forms[1];
    if (b === 1) return forms[0];
    return forms[2];
  }
  function tr(key, vars) {
    const e = I.T[key];
    let s = e ? e[li()] : key;
    if (vars) {
      s = s.replace(/\{(\w+)\|([^}]*)\}/g, (m, k, forms) => pluralRu(vars[k], forms.split('|')));
      s = s.replace(/\{(\w+)\}/g, (m, k) => (vars[k] == null ? '' : String(vars[k])));
    }
    return s;
  }
  const lbl = (group, code) => { const g = I.ENUM[group]; const e = g && g[code]; return e ? e[li()] : code == null ? '' : String(code); };
  const catEmoji = (c) => (I.CAT[c] || I.CAT.boshqa)[0];
  const catLabel = (c) => (I.CAT[c] ? I.CAT[c][1 + li()] : String(c || ''));
  const distLabel = (d) => (I.DISTRICT[d] ? I.DISTRICT[d][li()] : String(d || ''));
  function initLang() {
    const forced = Q.get('lang');
    let l = forced === 'ru' || forced === 'uz' ? forced : store.get('lang', '');
    if (!l) { const u = IN_TG && tg.initDataUnsafe && tg.initDataUnsafe.user; l = u && /^ru/i.test(u.language_code || '') ? 'ru' : 'uz'; }
    LANG = l === 'ru' ? 'ru' : 'uz';
    if (forced) store.set('lang', LANG);
    document.documentElement.lang = LANG;
  }

  // ---------- time, money, distance ----------
  const now = () => Date.now() + S.skew;
  const dkey = (ms) => new Date(ms + TZ).toISOString().slice(0, 10);
  const todayKey = () => dkey(now());
  const lt = (ms) => new Date(ms + TZ);
  const fmtHM = (v) => { const d = lt(typeof v === 'number' ? v : Date.parse(v)); return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`; };
  function fmtDM(ms) { const d = lt(ms); return LANG === 'ru' ? `${d.getUTCDate()} ${I.MONTHS.ru[d.getUTCMonth()]}` : `${d.getUTCDate()}-${I.MONTHS.uz[d.getUTCMonth()]}`; }
  function fmtDateKey(key) { if (!key) return ''; const ms = Date.parse(key + 'T12:00:00+05:00'); return fmtDM(ms) + (key.slice(0, 4) !== todayKey().slice(0, 4) ? ' ' + key.slice(0, 4) : ''); }
  function dayLabel(ms) {
    const diff = Math.round((Date.parse(dkey(ms)) - Date.parse(todayKey())) / DAY);
    if (diff === 0) return tr('today');
    if (diff === 1) return tr('tomorrow');
    if (diff === -1) return tr('yesterday');
    if (diff === 2) return tr('day_after');
    return `${I.WEEKDAYS[LANG][lt(ms).getUTCDay()]}, ${fmtDM(ms)}`;
  }
  const fmtWhen = (v) => { const ms = typeof v === 'number' ? v : Date.parse(v); return `${dayLabel(ms)}, ${fmtHM(ms)}`; };
  const fmtShort = (v) => { const d = lt(Date.parse(v)); return `${pad(d.getUTCDate())}.${pad(d.getUTCMonth() + 1)} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`; };
  const toInput = (ms) => new Date(ms + TZ).toISOString().slice(0, 16);
  const fromInput = (v) => (v && Number.isFinite(Date.parse(`${v}:00+05:00`)) ? `${v}:00+05:00` : '');
  const atDay = (off, h) => Date.parse(`${dkey(now() + off * DAY)}T${pad(h)}:00:00+05:00`);
  const grp = (n) => String(Math.round(Math.abs(Number(n) || 0))).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  const money = (n) => `${Number(n) < 0 ? '−' : ''}${grp(n)} ${tr('som')}`;
  const pctTxt = (p) => String(Math.round(Number(p) * 100) / 100).replace('.', ','); // 17,5 (decimal comma, as fmtDist)
  const commission = (amount, pct) => Math.floor((Number(amount) || 0) * (Number(pct) || 0) / 100 + 0.5);
  function fmtDist(m) {
    if (m == null) return '';
    if (m < 1000) return tr('meters', { n: Math.max(10, Math.round(m / 10) * 10) });
    return tr('km', { n: m >= 100000 ? Math.round(m / 1000) : (m / 1000).toFixed(1).replace('.', ',') });
  }
  // non-breaking spaces: a number never wraps in the middle
  const fmtPhone = (p) => (/^\+998\d{9}$/.test(p || '') ? `+998 ${p.slice(4, 6)} ${p.slice(6, 9)} ${p.slice(9, 11)} ${p.slice(11)}` : String(p || ''));
  function normPhone(v) {
    const d = String(v || '').replace(/\D/g, '');
    if (!d) return '';
    if (d.length === 9) return '+998' + d;
    if (d.length === 12 && d.startsWith('998')) return '+' + d;
    return null;
  }
  // days since fresh_at; negative = an announced opening still ahead
  const ageDays = (key) => Math.round((Date.parse(todayKey()) - Date.parse(key)) / DAY);
  const isFuture = (b) => !!b.fresh_at && b.fresh_at > todayKey();
  const isHot = (b) => !!b.fresh_at && !isFuture(b) && ageDays(b.fresh_at) <= 7;
  function ageText(days) {
    if (days <= 0) return tr('age_today');
    if (days === 1) return tr('age_yesterday');
    if (days < 60) return tr('age_days', { n: days });
    if (days < 345) return tr('age_months', { n: Math.round(days / 30) });
    return tr('age_years', { n: Math.max(1, Math.round(days / 365)) });
  }
  function freshText(b) {
    if (!b.fresh_at) return '';
    if (isFuture(b)) return tr('opens_on', { date: fmtDateKey(b.fresh_at) });
    return tr(OPENED_BASIS.includes(b.fresh_basis) ? 'opened_ago' : 'seen_ago', { age: ageText(ageDays(b.fresh_at)) });
  }
  // Blogger ads (API §6 Ad): the same 30-day rule as the server's priority order and the 📣 chip (ad_last_at >= today - 30)
  const AD_DAYS = 30;
  // «Свежие бизнесы»: businesses found in an Instagram search of local blogger ads carry this signal.
  // The chip filters on the client: it loads every business advertised within FOUND_AD_DAYS and keeps the marked ones.
  const FOUND_SIGNAL = 'fresh_find', FOUND_AD_DAYS = 365, FOUND_MAX = 600;
  const adFresh = (b) => !!(b && b.ad_last_at) && ageDays(b.ad_last_at) <= AD_DAYS;
  const adsOf = (b) => (Array.isArray(b && b.ads) ? b.ads : []).filter((a) => a && typeof a === 'object');
  // "25-noy" / "25 ноя" from a YYYY-MM-DD key (the badge); the sheet uses fmtDateKey
  function fmtDayShort(key) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(key || '')) return '';
    const d = Number(key.slice(8, 10)), m = I.MONTHS_SHORT[LANG][Number(key.slice(5, 7)) - 1] || '';
    return LANG === 'ru' ? `${d} ${m}` : `${d}-${m}`;
  }
  // 8 400 → "8 400 obunachi"; 12 500 → "12,5 ming obunachi" / "12,5 тыс. подписчиков"; 1 200 000 → "1,2 mln …"
  function fmtFollowers(n) {
    n = Math.round(Number(n));
    if (!Number.isFinite(n) || n < 0) return '';
    const dec = (x) => (x < 100 ? (Math.round(x * 10) / 10) : Math.round(x)).toString().replace('.', ',');
    if (n >= 1e6) return tr('fol_m', { n: dec(n / 1e6) });
    if (n >= 1e4) return tr('fol_k', { n: dec(n / 1e3) });
    return tr('fol_n', { n: grp(n), c: n });
  }
  // The reason chips: stored codes are written once (API §14 decision 11), so the freshness code is derived from
  // fresh_at today (none when older than a year), season_peak is dropped outside the season, unknown codes are hidden.
  const FRESH_TIERS = [[7, 'fresh_7d'], [30, 'fresh_30d'], [90, 'fresh_90d'], [180, 'fresh_180d'], [365, 'fresh_365d']];
  function reasonsOf(b) {
    let codes = (b.score_reasons || []).filter((r) => I.ENUM.reason[r]);
    const fi = codes.findIndex((r) => /^fresh_\d+d$/.test(r) || r === 'opening_soon');
    if (fi >= 0) {
      let code = null;
      if (b.fresh_at) {
        const d = ageDays(b.fresh_at);
        if (d < 0) code = d >= -60 ? 'opening_soon' : null;
        else { const t = FRESH_TIERS.find((x) => d <= x[0]); code = t ? t[1] : null; }
      }
      codes = code ? codes.map((r, i) => (i === fi ? code : r)) : codes.filter((r, i) => i !== fi);
    }
    const month = Number(todayKey().slice(5, 7));
    return codes.filter((r) => r !== 'season_peak' || (I.SEASON[b.category] || []).includes(month));
  }
  // Uzbek o‘/g‘ in data typed with an ASCII or other apostrophe, for display only (search ignores apostrophes)
  const uzq = (s) => String(s == null ? '' : s).replace(/([OoGg])['`ʻʼ’]/g, '$1‘');
  // OSM opening_hours → short local text: "Mo-Su 09:00-21:00" → "Har kuni 09:00–21:00" / "Ежедневно 09:00–21:00"
  const OSM_DAYS = { Mo: ['Du', 'Пн'], Tu: ['Se', 'Вт'], We: ['Ch', 'Ср'], Th: ['Pa', 'Чт'], Fr: ['Ju', 'Пт'], Sa: ['Sh', 'Сб'], Su: ['Ya', 'Вс'] };
  function fmtHours(v) {
    const s = String(v || '').trim();
    if (s === '24/7') return tr('h_247');
    return s.replace(/\bMo-Su\b/g, tr('h_daily')).replace(/\b(Mo|Tu|We|Th|Fr|Sa|Su)\b/g, (m) => OSM_DAYS[m][li()])
      .replace(/\boff\b/g, tr('h_off')).replace(/(\d)-(\d)/g, '$1–$2').replace(/\s*;\s*/g, ', ');
  }
  const isHttp = (u) => /^https?:\/\//i.test(String(u || ''));
  const dispName = (m) => (m ? m.name || (m.username ? '@' + m.username : 'ID ' + m.tg_id) : '');
  const initial = (s) => (String(s || '?').trim()[0] || '?').toUpperCase();

  // ---------- icons ----------
  const P = {
    list: '<path d="M8 6h12M8 12h12M8 18h12"/><circle cx="4" cy="6" r=".8"/><circle cx="4" cy="12" r=".8"/><circle cx="4" cy="18" r=".8"/>',
    map: '<path d="M9 4 3 6v14l6-2 6 2 6-2V4l-6 2-6-2z"/><path d="M9 4v14M15 6v14"/>',
    cal: '<rect x="3.5" y="5" width="17" height="15.5" rx="3"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
    wallet: '<rect x="3" y="6" width="18" height="14" rx="3"/><path d="M3 10h18M16 15h2"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
    search: '<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2"/>',
    filter: '<path d="M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1"/><circle cx="15" cy="6" r="2"/><circle cx="9" cy="12" r="2"/><circle cx="17" cy="18" r="2"/>',
    sort: '<path d="M7 4v16M3 8l4-4 4 4M17 20V4M13 16l4 4 4-4"/>',
    phone: '<path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2"/>',
    route: '<path d="M3 11 21 3l-8 18-2-8-8-2z"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    close: '<path d="M6 6l12 12M18 6L6 18"/>',
    chev: '<path d="M9 6l6 6-6 6"/>',
    check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
    pin: '<path d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/>',
    copy: '<rect x="8" y="8" width="12" height="12" rx="2.5"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
    target: '<circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2.5"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/>',
    edit: '<path d="M4 20h4L19 9l-4-4L4 16v4z"/><path d="m13.5 6.5 4 4"/>',
    users: '<circle cx="9" cy="8.5" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 5.2a3.5 3.5 0 0 1 0 6.6M17.5 14.2A6.5 6.5 0 0 1 21.5 20"/>',
    gear: '<circle cx="12" cy="12" r="3"/><path d="M12 2.5v3M12 18.5v3M21.5 12h-3M5.5 12h-3M18.7 5.3l-2.1 2.1M7.4 16.6l-2.1 2.1M18.7 18.7l-2.1-2.1M7.4 7.4 5.3 5.3"/>',
    chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
    note: '<path d="M5 4h10l4 4v12H5z"/><path d="M15 4v4h4M8 12h8M8 16h6"/>',
    walk: '<circle cx="13" cy="4.5" r="1.8"/><path d="m9 21 2-6 3 3v3M7 12l3-4 4 1 2 4M11 15l1-4"/>',
    hand: '<path d="M8 13V5.5a1.5 1.5 0 0 1 3 0V12M11 11V4.5a1.5 1.5 0 0 1 3 0V12M14 11.5V6a1.5 1.5 0 0 1 3 0v7c0 4-2.5 7-6 7-2.5 0-4-1.2-5.5-3.5L3.8 13a1.5 1.5 0 0 1 2.5-1.7L8 14"/>',
    undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 0 10h-3"/>',
    flag: '<path d="M5 21V4M5 4h11l-2 4 2 4H5"/>',
    deal: '<circle cx="12" cy="12" r="9"/><path d="M12 7v10M15 9.5c0-1.2-1.3-1.8-3-1.8s-3 .6-3 1.9 1.3 1.7 3 2.1 3 .9 3 2.2-1.3 1.9-3 1.9-3-.6-3-1.8"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.5"/>',
    bulb: '<path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2V16h5v-.1c0-.8.4-1.5 1-2A6 6 0 0 0 12 3z"/>',
    globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
    ext: '<path d="M14 4h6v6M20 4l-8.5 8.5"/><path d="M18 14v4.5a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 4 18.5v-11A1.5 1.5 0 0 1 5.5 6H10"/>',
  };
  const ic = (name, size) => `<svg class="ic" viewBox="0 0 24 24"${size ? ` style="width:${size}px;height:${size}px"` : ''} aria-hidden="true">${P[name] || ''}</svg>`;

  // ---------- Telegram & theme ----------
  const haptic = (kind) => {
    if (!IN_TG || !tg.HapticFeedback) return;
    try {
      if (kind === 'success' || kind === 'error' || kind === 'warning') tg.HapticFeedback.notificationOccurred(kind);
      else if (kind === 'select') tg.HapticFeedback.selectionChanged();
      else tg.HapticFeedback.impactOccurred(kind || 'light');
    } catch (e) { /* old client */ }
  };
  const ver = (v) => { try { return IN_TG && tg.isVersionAtLeast(v); } catch (e) { return false; } };
  const hexOk = (c) => /^#[0-9a-f]{6}$/i.test(c || '');
  function mix(a, b, t) {
    const p = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
    const x = p(a), y = p(b);
    return '#' + x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, '0')).join('');
  }
  function applyTheme() {
    const root = document.documentElement;
    const forced = Q.get('theme');
    let dark;
    if (forced === 'dark' || forced === 'light') dark = forced === 'dark';
    else if (IN_TG) dark = tg.colorScheme === 'dark';
    else dark = !!(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
    root.setAttribute('data-theme', dark ? 'dark' : 'light');
    ['--bg', '--surface', '--soft', '--ink', '--muted', '--line', '--line2'].forEach((k) => root.style.removeProperty(k));
    const tp = IN_TG && !forced ? tg.themeParams || {} : {};
    if (hexOk(tp.bg_color) && hexOk(tp.text_color)) {
      root.style.setProperty('--bg', tp.bg_color);
      root.style.setProperty('--ink', tp.text_color);
      root.style.setProperty('--surface', dark && hexOk(tp.section_bg_color) ? tp.section_bg_color : tp.bg_color);
      root.style.setProperty('--soft', hexOk(tp.secondary_bg_color) && tp.secondary_bg_color.toLowerCase() !== tp.bg_color.toLowerCase() ? tp.secondary_bg_color : mix(tp.bg_color, tp.text_color, 0.06));
      if (hexOk(tp.hint_color)) root.style.setProperty('--muted', tp.hint_color);
      root.style.setProperty('--line', mix(tp.bg_color, tp.text_color, 0.12));
      root.style.setProperty('--line2', mix(tp.bg_color, tp.text_color, 0.24));
    }
    if (IN_TG) {
      try { if (ver('6.1')) { tg.setHeaderColor('bg_color'); tg.setBackgroundColor('bg_color'); } } catch (e) { /* ignore */ }
      try { if (ver('7.10')) tg.setBottomBarColor('bg_color'); } catch (e) { /* ignore */ }
    }
  }
  function setupTelegram() {
    if (!IN_TG) return;
    try { tg.ready(); tg.expand(); } catch (e) { /* ignore */ }
    try { if (ver('7.7')) tg.disableVerticalSwipes(); } catch (e) { /* ignore */ }
    try { tg.onEvent('themeChanged', applyTheme); } catch (e) { /* ignore */ }
    try { tg.BackButton.onClick(() => closeSheet()); } catch (e) { /* ignore */ }
  }
  // Only http(s): Telegram refuses other schemes itself, and outside Telegram nothing else is opened either.
  function openLink(url) {
    if (!isHttp(url)) return;
    if (IN_TG) { try { tg.openLink(url); } catch (e) { /* refused by the client: never fall back to window.open */ } return; }
    window.open(url, '_blank', 'noopener');
  }
  const yandexRoute = (b) => `https://yandex.uz/maps/?rtext=~${b.lat},${b.lon}&rtt=auto`;
  // several stops in the given order; the leading "~" (an empty first point) = from where the driver is now
  const yandexRouteMany = (list) => `https://yandex.uz/maps/?rtext=~${list.map((b) => `${b.lat},${b.lon}`).join('~')}&rtt=auto`;
  const yandexPin = (b) => `https://yandex.uz/maps/?pt=${b.lon},${b.lat}&z=17&l=map`;
  const googleRoute = (b) => `https://www.google.com/maps/dir/?api=1&destination=${b.lat},${b.lon}`;

  // ---------- API ----------
  function mkErr(code, extra) { const e = new Error(code); e.code = code; return Object.assign(e, extra || {}); }
  const isNet = (e) => e && (e.code === 'network' || e.code === 'timeout');
  async function api(action, body) {
    let status = 0, data = {};
    if (MOCK) {
      try { const r = await M.call(action, body || {}); status = r.status; data = r.data || {}; }
      catch (e) { setOffline(true); throw mkErr('network'); }
    } else {
      const ac = typeof AbortController === 'function' ? new AbortController() : null;
      const timer = ac ? setTimeout(() => ac.abort(), 20000) : 0;
      try {
        const res = await fetch(API + action, { method: 'POST', headers: { 'content-type': 'application/json', 'x-telegram-init-data': INIT }, body: JSON.stringify(body || {}), signal: ac ? ac.signal : undefined });
        status = res.status;
        try { data = (await res.json()) || {}; } catch (e) { data = {}; }
      } catch (e) {
        setOffline(true);
        throw mkErr(ac && ac.signal.aborted ? 'timeout' : 'network');
      } finally { clearTimeout(timer); }
    }
    setOffline(false);
    if (status < 200 || status >= 300 || !data.ok) {
      throw mkErr(data.error || 'http', { http: status, field: data.field, status: data.status, limit: data.limit, duplicate_id: data.duplicate_id, duplicate_visible: data.duplicate_visible });
    }
    return data;
  }
  function errText(e) {
    const c = e && e.code;
    if (c === 'bad_request') return tr('err_bad_request', { field: e.field ? lbl('field', String(e.field).replace(/\.\d+/g, '')) : '?' }); // packages.2.name → packages.name
    if (c === 'limit') return tr('err_limit', { limit: e.limit != null ? e.limit : '' });
    if (c === 'origin') return tr('err_init_data');
    if (c && I.T['err_' + c]) return tr('err_' + c);
    return tr('err_generic');
  }

  // ---------- toast, offline ----------
  let toastT = 0;
  function toast(text, action, ms) {
    const el = $('toast');
    el.innerHTML = `<span>${esc(text)}</span>${action ? `<button type="button">${esc(action.label)}</button>` : ''}`;
    el.classList.toggle('act', !!action);
    if (action) el.querySelector('button').onclick = () => { el.classList.remove('on', 'act'); action.fn(); };
    el.classList.add('on');
    clearTimeout(toastT);
    toastT = setTimeout(() => el.classList.remove('on', 'act'), ms || (action ? 7000 : 2800));
  }
  function setOffline(v) {
    if (S.offline === v) return;
    S.offline = v;
    const el = $('offline');
    el.textContent = tr('offline');
    el.hidden = !v || !S.booted;
    if (!v && S.booted) { toast(tr('back_online')); if (S.list.cachedAt) { S.list.dirty = true; if (S.tab === 'biz') loadList(true); } }
  }

  // ---------- sheets ----------
  function syncBack() {
    if (!IN_TG) return;
    try { if (S.sheets.length) tg.BackButton.show(); else tg.BackButton.hide(); } catch (e) { /* ignore */ }
  }
  function sheet(title, html, opts) {
    opts = opts || {};
    const ov = document.createElement('div');
    ov.className = 'ov';
    ov.innerHTML = `<div class="sheet" role="dialog" aria-modal="true" aria-label="${esc(title)}"><div class="grab"></div><div class="sh-h"><h2>${esc(title)}</h2><button class="x" type="button" aria-label="${esc(tr('close'))}">${ic('close', 18)}</button></div><div class="sh-b">${html || ''}</div></div>`;
    document.body.appendChild(ov);
    const sh = { ov, body: ov.querySelector('.sh-b'), cleanup: [], setTitle(x) { ov.querySelector('.sh-h h2').textContent = x; }, close: () => closeSheet(sh) };
    ov.addEventListener('click', (e) => { if (e.target === ov) closeSheet(sh); });
    ov.querySelector('.x').addEventListener('click', () => closeSheet(sh));
    if (opts.onClose) sh.cleanup.push(opts.onClose);
    S.sheets.push(sh);
    syncBack();
    return sh;
  }
  function closeSheet(sh) {
    const i = sh ? S.sheets.indexOf(sh) : S.sheets.length - 1;
    if (i < 0) return;
    const [x] = S.sheets.splice(i, 1);
    x.cleanup.forEach((fn) => { try { fn(); } catch (e) { /* ignore */ } });
    x.ov.classList.add('out');
    setTimeout(() => x.ov.remove(), 220);
    syncBack();
  }
  const closeAll = () => { while (S.sheets.length) closeSheet(); };
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && S.sheets.length) closeSheet(); });
  function ask(text, okLabel, danger) {
    return new Promise((resolve) => {
      let done = false;
      const sh = sheet(tr('confirm'), `<p style="margin:0;font-size:15px">${esc(text)}</p><div class="btns"><button class="btn light" type="button" data-a="0">${esc(tr('cancel'))}</button><button class="btn ${danger ? 'danger' : 'coral'}" type="button" data-a="1">${esc(okLabel)}</button></div>`, { onClose: () => { if (!done) { done = true; resolve(false); } } });
      sh.body.addEventListener('click', (e) => {
        const b = e.target.closest('[data-a]'); if (!b) return;
        done = true; resolve(b.dataset.a === '1'); closeSheet(sh);
      });
    });
  }
  // While saving, the button shows a spinner in place of its label (a slow mobile link would otherwise look idle).
  async function busy(btn, fn, onError) {
    let label = null;
    if (btn) { btn.disabled = true; label = btn.innerHTML; btn.classList.add('busy'); btn.innerHTML = '<span class="spin" aria-hidden="true"></span>'; }
    try { return await fn(); }
    catch (e) { haptic('error'); if (!onError || !onError(e)) toast(errText(e)); return null; }
    finally { if (btn) { btn.disabled = false; btn.classList.remove('busy'); if (label != null) btn.innerHTML = label; } }
  }
  async function copyText(text, msg, shown) {
    let ok = false;
    try { await navigator.clipboard.writeText(text); ok = true; } catch (e) {
      try { const ta = document.createElement('textarea'); ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0'; document.body.appendChild(ta); ta.select(); ok = document.execCommand('copy'); ta.remove(); } catch (e2) { ok = false; }
    }
    toast(ok ? msg || tr('copied') : shown || text);
  }
  const skel = (n) => Array.from({ length: n || 3 }, () => '<div class="skc"><div class="row" style="justify-content:flex-start;gap:10px"><div class="sk" style="width:44px;height:44px;border-radius:13px"></div><div style="flex:1;display:flex;flex-direction:column;gap:7px"><div class="sk" style="height:14px;width:70%"></div><div class="sk" style="height:11px;width:45%"></div></div></div><div class="sk" style="height:6px"></div><div class="sk" style="height:11px;width:85%"></div><div class="row"><div class="sk" style="height:40px;flex:1;border-radius:12px"></div><div class="sk" style="height:40px;flex:1;border-radius:12px"></div></div></div>').join('');
  const emptyBox = (title, sub, btnHtml) => `<div class="empty"><img src="brand/bear.svg" alt=""><b>${esc(title)}</b>${sub ? `<span>${esc(sub)}</span>` : ''}${btnHtml || ''}</div>`;
  const errBox = (id) => `<div class="empty"><b>${esc(tr('load_fail'))}</b><button class="btn light sm" type="button" id="${id}">${esc(tr('retry'))}</button></div>`;

  // ---------- tags ----------
  const STATUS_CLS = { yangi: '', rejada: 'blue', boglanildi: 'violet', uchrashuv: 'teal', muzokara: 'warn', mijoz: 'ok', rad: 'bad', yopiq: '' };
  const STAGE_CLS = { yangi: '', taklif: 'blue', kelishildi: 'violet', tolandi: 'ok', yoqotildi: 'bad' };
  const MST_CLS = { rejada: 'blue', otkazildi: 'ok', kochirildi: 'warn', bekor: 'bad' };
  const MGR_CLS = { kutilmoqda: 'warn', faol: 'ok', bloklangan: 'bad' };
  const statusTag = (s) => `<span class="tag ${STATUS_CLS[s] || ''}">${esc(lbl('status', s))}</span>`;
  const stageTag = (s) => `<span class="tag ${STAGE_CLS[s] || ''}">${esc(lbl('stage', s))}</span>`;
  const mstTag = (s) => `<span class="tag ${MST_CLS[s] || ''}">${esc(lbl('mstatus', s))}</span>`;
  const mgrTag = (s) => `<span class="tag ${MGR_CLS[s] || ''}">${esc(lbl('mgr', s))}</span>`;
  const scoreCls = (n) => (n >= 70 ? 'hi' : n >= 40 ? 'mid' : '');
  const NEG = ['chain', 'low_confidence'];
  const reasonHtml = (r) => `<span class="${NEG.includes(r) ? 'neg' : ''}">${esc(lbl('reason', r))}</span>`;
  function assignTag(b) {
    if (b.assigned_to == null) return isOwner() ? `<span class="tag">${esc(tr('tag_free'))}</span>` : '';
    if (b.assigned_to === S.me.tg_id) return `<span class="tag blue">${esc(tr('tag_mine'))}</span>`;
    return `<span class="tag">👤 ${esc(b.assigned_name || 'ID ' + b.assigned_to)}</span>`;
  }

  // ---------- location ----------
  function tgLoc(askUser) {
    return new Promise((resolve) => {
      const LM = tg.LocationManager;
      let done = false;
      const fin = (v) => { if (!done) { done = true; resolve(v); } };
      setTimeout(() => fin(undefined), 15000);
      const go = () => {
        if (!LM.isLocationAvailable) return fin(undefined);
        if (!askUser && !LM.isAccessGranted) return fin(null);
        LM.getLocation((d) => fin(d ? { lat: d.latitude, lon: d.longitude, acc: d.horizontal_accuracy } : null));
        return null;
      };
      try { if (LM.isInited) go(); else LM.init(go); } catch (e) { fin(undefined); }
    });
  }
  function navLoc(askUser) {
    return new Promise((resolve) => {
      if (!navigator.geolocation) { resolve(null); return; }
      const run = () => navigator.geolocation.getCurrentPosition(
        (p) => resolve({ lat: p.coords.latitude, lon: p.coords.longitude, acc: p.coords.accuracy }),
        () => resolve(null), { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 });
      if (askUser) { run(); return; }
      if (!navigator.permissions || !navigator.permissions.query) { resolve(null); return; }
      navigator.permissions.query({ name: 'geolocation' }).then((st) => (st.state === 'granted' ? run() : resolve(null))).catch(() => resolve(null));
    });
  }
  async function getLocation(askUser) {
    if (S.geo && Date.now() - S.geo.at < 2 * MIN) return S.geo;
    let p = null;
    if (MOCK) { await sleep(120); p = { lat: 40.3866, lon: 71.7869, acc: 25 }; }
    else {
      if (IN_TG && tg.LocationManager && ver('8.0')) {
        const r = await tgLoc(askUser);
        if (r) p = r;
        else if (r === null) { S.geoDenied = !!askUser; return null; }
      }
      if (!p) p = await navLoc(askUser);
    }
    if (!p) { if (askUser) S.geoDenied = true; return null; }
    S.geoDenied = false;
    S.geo = Object.assign({ at: Date.now() }, p);
    // stored on the server (owner sees it, morning digest) only after the driver's own location action (API §7.3);
    // the quiet fix on app open only shows distances
    if (askUser && Date.now() - store.get('locsent', 0) >= 5 * MIN) {
      store.set('locsent', Date.now());
      api('location_update', { lat: +p.lat.toFixed(6), lon: +p.lon.toFixed(6) }).catch(() => { /* best effort */ });
    }
    return S.geo;
  }
  // Telegram asks only once; after a refusal the permission lives in the bot's settings (true = they were opened)
  function geoSettings() {
    const LM = IN_TG && tg.LocationManager;
    if (!(LM && LM.isInited && LM.isAccessRequested && !LM.isAccessGranted)) return false;
    try { LM.openSettings(); } catch (x) { /* old client */ }
    return true;
  }
  const center = () => (S.settings && S.settings.center) || CENTER;

  // ---------- Leaflet (loaded on first use) ----------
  let leafletP = null;
  function loadLeaflet() {
    if (window.L && window.L.map) return Promise.resolve(window.L);
    if (!leafletP) {
      const tryOne = (i) => new Promise((ok, fail) => {
        const [js, cssUrl] = LEAFLET.src[i];
        const css = document.createElement('link');
        css.rel = 'stylesheet'; css.href = cssUrl; css.crossOrigin = 'anonymous'; css.integrity = LEAFLET.css;
        document.head.appendChild(css);
        const s = document.createElement('script');
        s.src = js; s.crossOrigin = 'anonymous'; s.integrity = LEAFLET.js;
        s.onload = () => ok(window.L);
        s.onerror = () => { css.remove(); s.remove(); fail(new Error('leaflet')); };
        document.head.appendChild(s);
      });
      leafletP = tryOne(0).catch(() => tryOne(1)).catch((e) => { leafletP = null; throw e; });
    }
    return leafletP;
  }
  // Pin colours: a free 'yangi' business by score; one in work by status. Muzokara (fuchsia) and Rad (dark red) do not
  // collide with the score colours (amber, grey), and "you" is drawn as a black dot, not a blue one (legend lists all).
  const STATUS_PIN = { rejada: '#2463EB', boglanildi: '#6D4AE0', uchrashuv: '#0E8A7E', muzokara: '#C026D3', mijoz: '#1E8E4E', rad: '#8B1E1E', yopiq: '#48484E' };
  const PIN_STATUSES = ['rejada', 'boglanildi', 'uchrashuv', 'muzokara', 'mijoz', 'rad'];
  function pinColor(p) {
    if (p.status === 'yangi') return p.score >= 70 ? '#FF5A3C' : p.score >= 40 ? '#F5A524' : '#A1A1A6';
    return STATUS_PIN[p.status] || '#A1A1A6';
  }
  const inkColor = () => getComputedStyle(document.documentElement).getPropertyValue('--ink').trim() || '#0E0E10';

  // ===================================================================
  // Tabs
  // ===================================================================
  const TABS = [['biz', 'list', 'tab_biz'], ['map', 'map', 'tab_map'], ['meet', 'cal', 'tab_meet'], ['deals', 'wallet', 'tab_deals'], ['prof', 'user', 'tab_prof']];
  function renderTabs() {
    const c = S.counts || {};
    const badge = { biz: c.basket || 0, meet: c.needs_result || 0, prof: isOwner() ? c.pending_managers || 0 : 0 };
    $('tabRow').innerHTML = TABS.map((x) => `<button type="button" data-tab="${x[0]}" class="${S.tab === x[0] ? 'on' : ''}" aria-label="${esc(tr(x[2]))}">${ic(x[1], 22)}<span>${esc(tr(x[2]))}</span>${badge[x[0]] ? `<i>${badge[x[0]]}</i>` : ''}</button>`).join('');
    $('tabs').hidden = false;
    drawBasketBar(); // the counts changed: the basket bar on Bizneslar follows the badge
  }
  $('tabRow').addEventListener('click', (e) => { const b = e.target.closest('[data-tab]'); if (b) setTab(b.dataset.tab); });
  function setTab(tab, silent) {
    if (!TABS.some((x) => x[0] === tab)) tab = 'biz';
    if (S.tab !== tab) S.scroll[S.tab] = window.scrollY;
    const changed = S.tab !== tab;
    S.tab = tab;
    document.querySelectorAll('.view').forEach((v) => v.classList.toggle('on', v.id === 'v-' + tab));
    renderTabs();
    renderView(tab);
    window.scrollTo(0, changed ? S.scroll[tab] || 0 : window.scrollY);
    if (!silent && changed) haptic('select');
  }
  function renderView(tab) {
    if (tab === 'biz') renderBiz();
    else if (tab === 'map') renderMap();
    else if (tab === 'meet') renderMeet();
    else if (tab === 'deals') renderDeals();
    else if (tab === 'prof') renderProf();
  }
  function rebuildAll() {
    ['v-biz', 'v-map', 'v-meet', 'v-deals', 'v-prof'].forEach((id) => { const v = $(id); if (id !== 'v-map') { v.innerHTML = ''; delete v.dataset.built; } });
    MAP.built = false;
    renderTabs();
    renderView(S.tab);
    if (S.tab !== 'map') { const mv = $('v-map'); if (mv.dataset.built) renderMapChrome(); }
  }

  async function refreshMe() {
    try {
      const r = await api('me');
      applyMe(r);
      store.keep('me', r);
      renderTabs();
      return r;
    } catch (e) { if (LOCKED.includes(e.code)) forgetCache(); return null; }
  }
  // access lost (blocked, not approved, stale session): the offline copy must not outlive it
  const LOCKED = ['blocked', 'not_approved', 'init_data'];
  function forgetCache() { store.del('me'); store.del('list'); }
  function applyMe(r) {
    S.me = r.me; S.settings = r.settings; S.counts = r.counts; S.facets = r.facets; S.today = r.today;
    if (r.server_time && !S.fromCache) S.skew = Date.parse(r.server_time) - Date.now();
    if (Math.abs(S.skew) < 30000) S.skew = 0;
  }

  // ===================================================================
  // Bizneslar
  // ===================================================================
  function activeFilterCount() {
    const f = S.f;
    return (f.category.length ? 1 : 0) + (f.district.length ? 1 : 0) + (f.status.length ? 1 : 0) + (f.free ? 1 : 0) + (f.assigned_to ? 1 : 0);
  }
  function quickChips(withSort) {
    const f = S.f;
    return `${withSort ? `<button type="button" class="chip sort" data-q="sort">${ic('sort', 16)} ${esc(lbl('sort', f.sort))}</button>` : ''}
      <button type="button" class="chip ${f.ad_days ? 'on' : ''}" data-q="ads">📣 ${esc(tr('chip_ads'))}</button>
      <button type="button" class="chip ${f.signal ? 'on' : ''}" data-q="found">🆕 ${esc(tr('chip_found'))}</button>
      <button type="button" class="chip ${f.fresh_days ? 'on' : ''}" data-q="fresh">🔥 ${esc(tr('chip_fresh'))}</button>
      <button type="button" class="chip ${f.mine ? 'on' : ''}" data-q="mine">${esc(tr('chip_mine'))}${S.counts && S.counts.my_businesses ? ` <span class="n">${S.counts.my_businesses}</span>` : ''}</button>
      <button type="button" class="chip ${f.has_phone ? 'on' : ''}" data-q="phone">${ic('phone', 15)} ${esc(tr('chip_phone'))}</button>`;
  }
  function onQuickChip(kind) {
    const f = S.f;
    if (kind === 'sort') { openSort(); return; }
    if (kind === 'fresh') f.fresh_days = f.fresh_days ? null : 90;
    if (kind === 'ads') f.ad_days = f.ad_days ? null : AD_DAYS;
    if (kind === 'found') f.signal = f.signal ? null : FOUND_SIGNAL;
    if (kind === 'mine') { f.mine = !f.mine; if (f.mine) f.free = false; }
    if (kind === 'phone') f.has_phone = !f.has_phone;
    haptic('select');
    filtersChanged();
  }
  function filtersChanged() {
    S.foundIds = null;
    S.list.dirty = true; MAP.dirty = true;
    if (S.tab === 'biz') { renderBizChrome(); loadList(true); }
    if (S.tab === 'map') { renderMapChrome(); loadMapPoints(); }
  }
  function renderBiz() {
    const el = $('v-biz');
    if (!el.dataset.built) {
      el.dataset.built = '1';
      el.innerHTML = `
        ${MOCK ? `<div class="mockbar">${esc(tr('mock_bar'))} · ${esc(tr(MOCK_AS === 'owner' ? 'mock_owner' : MOCK_AS === 'empty' ? 'mock_empty' : MOCK_AS === 'operator' ? 'mock_operator' : 'mock_manager'))}</div>` : ''}
        <div class="bhead"><div><h1 class="h1">${esc(tr('biz_title'))}</h1><span class="sub" id="bizTotal">&nbsp;</span></div>
          <button class="btn coral sm" type="button" id="bizAdd">${ic('plus', 18)} ${esc(tr('biz_add'))}</button></div>
        <div id="bizBasket"></div>
        <div class="stick" id="bizStick">
          <div class="search"><label class="sbox">${ic('search', 18)}<input type="search" id="bizQ" enterkeyhint="search" autocomplete="off" placeholder="${esc(tr('search_ph'))}" aria-label="${esc(tr('search_ph'))}"><button class="clr" type="button" id="bizQx" aria-label="${esc(tr('search_clear'))}" hidden>${ic('close', 16)}</button></label>
            <button class="iconbtn" type="button" id="bizFilt" aria-label="${esc(tr('filters'))}">${ic('filter', 20)}<span class="dot" id="bizFiltN" hidden></span></button></div>
          <div class="chips" id="bizChips"></div>
        </div>
        <div id="bizNote"></div>
        <div class="cards" id="bizList"></div>
        <div class="loadmore" id="bizMore"></div>`;
      const q = $('bizQ');
      q.value = S.f.q;
      let qt = 0;
      q.addEventListener('input', () => {
        $('bizQx').hidden = !q.value;
        clearTimeout(qt);
        qt = setTimeout(() => { const v = q.value.trim(); if (v !== S.f.q) { S.f.q = v; filtersChanged(); } }, 380);
      });
      q.addEventListener('keydown', (e) => { if (e.key === 'Enter') q.blur(); });
      $('bizQx').addEventListener('click', () => { q.value = ''; $('bizQx').hidden = true; if (S.f.q) { S.f.q = ''; filtersChanged(); } });
      $('bizFilt').addEventListener('click', openFilters);
      $('bizAdd').addEventListener('click', () => openBizForm(null));
      $('bizBasket').addEventListener('click', (e) => { if (e.target.closest('#bizBasketBtn')) { haptic('light'); openBasket(); } });
      $('bizChips').addEventListener('click', (e) => { const b = e.target.closest('[data-q]'); if (b) onQuickChip(b.dataset.q); });
      $('bizList').addEventListener('click', onListClick);
      $('bizNote').addEventListener('click', (e) => {
        if (e.target.closest('#callLog')) { logCall(); return; }
        if (e.target.closest('#callSkip')) { S.callLog = null; renderListPart(); return; }
        if (!e.target.closest('#geoAsk') || geoSettings()) return;
        S.geo = null; chooseSort('near');
      });
      $('bizMore').addEventListener('click', (e) => { if (e.target.closest('#bizMoreBtn')) loadList(false); if (e.target.closest('#bizRetry')) loadList(true); });
      if ('IntersectionObserver' in window) {
        const io = new IntersectionObserver((en) => { if (en.some((x) => x.isIntersecting) && S.tab === 'biz' && !S.list.loading && !S.list.done && !S.list.err && S.list.items.length) loadList(false); }, { rootMargin: '600px 0px' });
        io.observe($('bizMore'));
      }
      const stick = $('bizStick');
      window.addEventListener('scroll', () => { if (S.tab === 'biz') stick.classList.toggle('stuck', stick.getBoundingClientRect().top <= 32 && window.scrollY > 40); }, { passive: true });
    }
    renderBizChrome();
    if (S.list.dirty) loadList(true); else renderListPart();
  }
  function renderBizChrome() {
    if (!$('bizChips')) return;
    drawBasketBar();
    $('bizChips').innerHTML = quickChips(true);
    const n = activeFilterCount();
    $('bizFiltN').hidden = !n; $('bizFiltN').textContent = n;
    if ($('bizQ').value.trim() !== S.f.q) $('bizQ').value = S.f.q;
    $('bizQx').hidden = !$('bizQ').value;
  }
  function filterBody(forMap) {
    const f = S.f, b = {};
    if (f.q) b.q = f.q;
    if (f.category.length) b.category = f.category.slice();
    if (f.district.length) b.district = f.district.slice();
    if (f.status.length) b.status = f.status.slice();
    if (f.fresh_days) b.fresh_days = f.fresh_days;
    if (f.ad_days) b.ad_days = f.ad_days;
    else if (f.signal) b.ad_days = FOUND_AD_DAYS;
    if (f.mine) b.mine = true;
    if (f.free) b.free = true;
    if (isOwner() && f.assigned_to) b.assigned_to = f.assigned_to;
    if (f.has_phone) b.has_phone = true;
    if (!forMap) {
      b.sort = f.sort;
      if (S.geo) { b.lat = +S.geo.lat.toFixed(6); b.lon = +S.geo.lon.toFixed(6); }
      else if (f.sort === 'near') { const c = center(); b.lat = c.lat; b.lon = c.lon; }
    }
    return b;
  }
  const isFiltered = () => !!(S.f.q || activeFilterCount() || S.f.fresh_days || S.f.ad_days || S.f.signal || S.f.mine || S.f.has_phone);
  // all businesses of the current filters that carry S.f.signal (pages of 100 until done or FOUND_MAX)
  async function fetchFound() {
    const out = [], seen = new Set();
    for (let offset = 0; offset < FOUND_MAX; offset += 100) {
      const r = await api('businesses', Object.assign(filterBody(false), { limit: 100, offset }));
      r.items.forEach((x) => { if (!seen.has(x.id)) { seen.add(x.id); if ((x.signals || []).includes(S.f.signal)) out.push(x); } });
      if (r.items.length < 100 || offset + 100 >= r.total) break;
    }
    return out;
  }
  async function loadFound(L, seq) {
    try {
      const items = await fetchFound();
      if (seq !== L.seq) return;
      L.items = items; L.total = items.length; L.done = true; L.near = '';
      S.foundIds = new Set(items.map((x) => x.id));
    } catch (e) {
      if (seq !== L.seq) return;
      L.err = e;
    } finally {
      if (seq === L.seq) { L.loading = false; renderListPart(); }
    }
  }
  async function loadList(reset) {
    const L = S.list;
    if (reset) { L.seq++; L.items = []; L.total = 0; L.done = false; L.err = null; L.cachedAt = 0; L.loading = false; L.at = null; }
    if (L.loading) return;
    const seq = L.seq;
    L.loading = true; L.dirty = false;
    renderListPart();
    if (S.f.signal) { await loadFound(L, seq); return; }
    const body = Object.assign(filterBody(false), { limit: PAGE, offset: L.items.length });
    // later pages keep the point of page 1: a new GPS fix in between would reshuffle the "near" order
    if (body.offset > 0 && L.at) { if (L.at.lat == null) { delete body.lat; delete body.lon; } else { body.lat = L.at.lat; body.lon = L.at.lon; } }
    try {
      const r = await api('businesses', body);
      if (seq !== L.seq) return;
      if (body.offset === 0) L.at = { lat: body.lat, lon: body.lon };
      const seen = new Set(L.items.map((x) => x.id));
      const fresh = r.items.filter((x) => !seen.has(x.id));
      L.items = L.items.concat(fresh);
      L.total = r.total;
      // done: an empty page, everything loaded, the offset came back clamped, or a page added nothing new
      L.done = !r.items.length || L.items.length >= r.total || r.offset !== body.offset || !fresh.length;
      L.near = body.lat != null ? (S.geo ? 'me' : 'center') : '';
      // only the plain first page is kept for offline use (a filtered subset would look like "the list")
      if (body.offset === 0 && !isFiltered()) store.keep('list', { items: r.items, total: r.total, at: Date.now(), near: L.near });
    } catch (e) {
      if (seq !== L.seq) return;
      if (!L.items.length) {
        const c = isNet(e) ? store.mine('list') : null;
        if (c && c.items) { L.items = c.items; L.total = c.total; L.done = true; L.cachedAt = c.at; L.near = c.near || ''; }
        else L.err = e;
      } else toast(errText(e));
    } finally {
      if (seq === L.seq) { L.loading = false; renderListPart(); }
    }
  }
  function renderListPart() {
    const L = S.list, list = $('bizList');
    if (!list) return;
    $('bizTotal').textContent = L.items.length || !L.loading ? tr('biz_total', { n: L.total }) : ' ';
    let note = '';
    // after a call: a strip that stays until the result is written or dismissed (a toast would vanish too soon)
    const cl = S.callLog;
    if (cl) note += `<p class="note callnote">📞 <b>${esc(uzq(cl.name))}</b>: ${esc(tr('call_log_short'))} <button class="btn coral sm" type="button" id="callLog">${esc(tr('write'))}</button><button class="btn light sm" type="button" id="callSkip">${esc(tr('close'))}</button></p>`;
    if (L.cachedAt) note += `<p class="note">📦 ${esc(tr('cached_at', { when: fmtShort(new Date(L.cachedAt).toISOString()) }))}</p>`;
    if (S.f.sort === 'near' || L.near) {
      if (S.geoDenied && !S.geo) note += `<p class="note">📍 ${esc(tr('geo_denied'))} <button class="btn light sm" type="button" id="geoAsk">${esc(tr('geo_settings'))}</button></p>`;
      else if (L.near) note += `<p class="note">📍 ${esc(tr(L.near === 'me' ? 'near_me' : 'near_center'))}</p>`;
    }
    $('bizNote').innerHTML = note;
    if (!L.items.length) {
      const offlineBox = () => { list.innerHTML = emptyBox(tr('offline_short'), tr('err_network'), `<button class="btn light sm" type="button" id="bizRetry3">${esc(tr('retry'))}</button>`); $('bizRetry3').onclick = () => loadList(true); };
      if (L.loading) list.innerHTML = skel(4);
      else if (L.err) { if (isNet(L.err)) offlineBox(); else { list.innerHTML = errBox('bizRetry2'); $('bizRetry2').onclick = () => loadList(true); } }
      else if (L.cachedAt) offlineBox(); // an empty saved list says nothing about the base: offer a retry, not "add"
      else {
        const filtered = isFiltered();
        list.innerHTML = filtered
          ? emptyBox(tr('empty_find_t'), tr('empty_find_s'), `<button class="btn light sm" type="button" id="bizReset">${esc(tr('reset_filters'))}</button>`)
          : emptyBox(tr('empty_db_t'), tr('empty_db_s'), `<button class="btn coral sm" type="button" id="bizAdd2">${ic('plus', 18)} ${esc(tr('add_title'))}</button>`);
        const r = $('bizReset'); if (r) r.onclick = () => { const s = S.f.sort; S.f = blankFilters(); S.f.sort = s; filtersChanged(); };
        const a = $('bizAdd2'); if (a) a.onclick = () => openBizForm(null);
      }
      $('bizMore').innerHTML = '';
      return;
    }
    list.innerHTML = L.items.map(bizCard).join('');
    $('bizMore').innerHTML = L.loading ? '<div class="spin"></div>' : L.done ? (L.cachedAt ? '' : esc(tr('list_end'))) : `<button class="btn light sm" type="button" id="bizMoreBtn">${esc(tr('load_more'))}</button>`;
    // the sentinel may already be in view (tall screen, short page): the observer then fires no new change
    if (!L.loading && !L.done && !L.err) {
      requestAnimationFrame(() => { const m = $('bizMore'); if (m && S.tab === 'biz' && m.getBoundingClientRect().top < window.innerHeight + 300) loadList(false); });
    }
  }
  function bizCard(b) {
    const hot = isHot(b);
    const reasons = reasonsOf(b).slice(0, 2).map(reasonHtml).join(' · ');
    const place = [b.address, b.landmark].filter(Boolean).map((x) => esc(uzq(x))).concat(b.district ? [esc(distLabel(b.district))] : []).join(' · ');
    const dist = b.distance_m != null ? `<b>${esc(fmtDist(b.distance_m))}</b>` : '';
    const approx = b.lat != null && b.geo_precision !== 'exact' ? ` <span class="approx">${esc(tr('approx'))}</span>` : '';
    return `<article class="bc" data-id="${b.id}">
      <div class="bc-top"><span class="emo" aria-hidden="true">${catEmoji(b.category)}</span>
        <div class="bc-t"><span class="bc-name">${esc(uzq(b.name))}</span>
          <div class="bc-sub"><span>${esc(catLabel(b.category))}</span>${b.fresh_at ? `<span class="fresh ${hot ? 'hot' : ''}">${hot ? `<span class="newb" title="${esc(tr('fresh_new'))}">🔥</span> ` : ''}${esc(freshText(b))}</span>` : ''}${assignTag(b) ? ' ' + assignTag(b) : ''}</div></div>
        ${statusTag(b.status)}</div>
      ${adBadge(b)}
      <div class="score" title="${esc(tr('score'))}"><div class="bar"><i class="${scoreCls(b.score)}" style="width:${Math.max(2, Math.min(100, b.score))}%"></i></div><b>${b.score}</b></div>
      ${reasons ? `<div class="why">${reasons}</div>` : ''}
      ${place || dist || approx ? `<div class="addr">${ic('pin')}<span>${place}${place && dist ? ' · ' : ''}${dist}${approx}</span></div>` : ''}
      <div class="bc-act">
        ${b.phone ? `<a class="btn sm coral" href="tel:${esc(b.phone)}" data-call="${b.id}">${ic('phone', 17)} ${esc(tr('call'))}</a>` : `<span class="btn sm light off">${esc(tr('no_phone'))}</span>`}
        ${b.lat != null ? `<button class="btn sm light" type="button" data-route="${b.id}">${ic('route', 17)} ${esc(tr('route'))}</button>` : `<span class="btn sm light off">${esc(tr('no_coords'))}</span>`}
      </div>
    </article>`;
  }
  // «📣 Blogerda reklama · @blogger · 25-noy»: the newest ad within 30 days; a tap opens its post (http(s) only),
  // without a link it is a plain strip and a tap opens the business like the rest of the card
  function adBadge(b) {
    if (!adFresh(b)) return '';
    const a = adsOf(b)[0] || {};
    const body = `<span class="lb">📣 ${esc(tr('ad_badge'))}</span>${a.blogger ? `<span class="u">· @${esc(a.blogger)}</span>` : ''}<span class="d">· ${esc(fmtDayShort(a.date || b.ad_last_at))}</span>`;
    return isHttp(a.url) ? `<button class="adb" type="button" data-ad="${b.id}" title="${esc(tr('ad_open'))}">${body}${ic('ext', 15)}</button>` : `<div class="adb">${body}</div>`;
  }
  const findBiz = (id) => S.list.items.find((x) => x.id === id);
  function onListClick(e) {
    const ad = e.target.closest('[data-ad]');
    if (ad) { const a = adsOf(findBiz(+ad.dataset.ad))[0]; if (a) { haptic('light'); openLink(a.url); } return; }
    const call = e.target.closest('[data-call]');
    if (call) { onCall(findBiz(+call.dataset.call), e); return; }
    const rt = e.target.closest('[data-route]');
    if (rt) { const b = findBiz(+rt.dataset.route); if (b) goRoute(b); return; }
    const card = e.target.closest('.bc');
    if (card) openBusiness(+card.dataset.id);
  }
  // a district/city point is a centroid: say so before sending the driver there
  function goRoute(b, approx) {
    haptic('light');
    if (approx === undefined ? b.geo_precision === 'district' || b.geo_precision === 'city' : approx) toast(tr('route_approx'), null, 5000);
    openLink(yandexRoute(b));
  }
  // The call itself goes through the tel: link; the number is also copied (some Telegram clients ignore tel:).
  function onCall(b, e) {
    if (!b || !b.phone) return;
    haptic('medium');
    copyText(b.phone, tr('copied_phone', { phone: fmtPhone(b.phone) }), fmtPhone(b.phone));
    S.pendingCall = { id: b.id, name: b.name, category: b.category, at: Date.now() };
    if (MOCK && e) e.preventDefault();
  }
  function logCall() {
    const c = S.callLog;
    if (!c) return;
    S.callLog = null;
    if (S.tab === 'biz') renderListPart();
    openVisit({ id: c.id, name: c.name, category: c.category }, 'qongiroq');
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden || !S.booted) return;
    const pc = S.pendingCall;
    if (pc && Date.now() - pc.at < 30 * MIN && Date.now() - pc.at > 4000) {
      S.pendingCall = null;
      S.callLog = { id: pc.id, name: pc.name, category: pc.category };
      if (S.tab === 'biz') { renderListPart(); window.scrollTo(0, 0); }
      else toast(tr('call_log_q', { name: uzq(pc.name) }), { label: tr('write'), fn: logCall }, 20000);
    }
    if (!S.sheets.length && Date.now() - S.lastRefresh > 90000) { S.lastRefresh = Date.now(); refreshMe(); }
  });
  function patchBiz(b) {
    if (!b) return;
    const i = S.list.items.findIndex((x) => x.id === b.id);
    if (i >= 0) { const d = S.list.items[i].distance_m; S.list.items[i] = Object.assign({}, b, { distance_m: b.distance_m != null ? b.distance_m : d }); if (S.tab === 'biz') renderListPart(); }
    MAP.dirty = true;
  }

  // ---------- sort & filters ----------
  function openSort() {
    const sh = sheet(tr('sort_title'), `<div class="radios">${SORTS.map((s) => `<button type="button" data-s="${s}" class="${S.f.sort === s ? 'on' : ''}"><span>${esc(lbl('sort', s))}</span>${S.f.sort === s ? ic('check', 18) : ''}</button>`).join('')}</div>
      <p class="hint">📣 ${esc(tr('sort_ads_hint'))}</p>
      <p class="hint">📍 ${esc(lbl('sort', 'near'))}: ${esc(tr('loc_notice'))}</p>`);
    sh.body.addEventListener('click', (e) => { const b = e.target.closest('[data-s]'); if (!b) return; closeSheet(sh); chooseSort(b.dataset.s); });
  }
  async function chooseSort(s) {
    S.f.sort = s;
    haptic('select');
    if (s === 'near') { renderBizChrome(); await getLocation(true); }
    filtersChanged();
  }
  async function ensureManagers(force) {
    if (!isOwner()) return [];
    if (S.mgrs && !force) return S.mgrs;
    try { const r = await api('managers', {}); S.mgrs = r.managers; } catch (e) { if (!S.mgrs) S.mgrs = []; }
    return S.mgrs;
  }
  async function openFilters() {
    const d = JSON.parse(JSON.stringify(S.f));
    if (isOwner()) await ensureManagers();
    const fac = S.facets || { districts: [], categories: [] };
    const catCount = {}; (fac.categories || []).forEach((c) => { catCount[c.code] = c.count; });
    const cats = CATS.slice().sort((a, b) => (catCount[b] || 0) - (catCount[a] || 0));
    const dists = (fac.districts || []).length ? fac.districts.map((x) => [x.name, x.count]) : DISTRICTS.map((x) => [x, null]);
    const sh = sheet(tr('f_title'), '');
    const draw = () => {
      const whose = d.mine ? 'mine' : d.free ? 'free' : 'all';
      sh.body.innerHTML = `
        <div class="sec">${esc(tr('f_whose'))}</div>
        <div class="seg" data-g="whose">${['all', 'mine', 'free'].map((k) => `<button type="button" data-v="${k}" class="${whose === k ? 'on' : ''}">${esc(k === 'all' ? tr('all') : k === 'mine' ? tr('chip_mine') : tr('f_free'))}</button>`).join('')}</div>
        ${isOwner() ? `<label class="f">${esc(tr('f_manager'))}<select class="in" id="fMgr"><option value="">${esc(tr('f_any_manager'))}</option>${(S.mgrs || []).filter((m) => m.status !== 'kutilmoqda').map((m) => `<option value="${m.tg_id}" ${d.assigned_to === m.tg_id ? 'selected' : ''}>${esc(dispName(m))}</option>`).join('')}</select></label>` : ''}
        <div class="sec">${esc(tr('f_fresh'))}</div>
        <div class="opts" data-g="fresh"><button type="button" data-v="" class="${!d.fresh_days ? 'on' : ''}">${esc(tr('all'))}</button>${FRESH_OPTS.map((n) => `<button type="button" data-v="${n}" class="${d.fresh_days === n ? 'on' : ''}">${esc(n === 365 ? tr('f_year') : tr('f_days', { n }))}</button>`).join('')}</div>
        <div class="sec">${esc(tr('f_status'))}</div>
        <div class="opts" data-g="status">${STATUSES.map((s) => `<button type="button" data-v="${s}" class="${d.status.includes(s) ? 'on' : ''}">${esc(lbl('status', s))}</button>`).join('')}</div>
        <p class="hint">${esc(tr('f_status_hint'))}</p>
        <div class="sec">${esc(tr('f_category'))}</div>
        <div class="opts" data-g="category">${cats.map((c) => `<button type="button" data-v="${c}" class="${d.category.includes(c) ? 'on' : ''}">${catEmoji(c)} ${esc(catLabel(c))}${catCount[c] ? ` <small>${catCount[c]}</small>` : ''}</button>`).join('')}</div>
        <div class="sec">${esc(tr('f_district'))}</div>
        <div class="opts" data-g="district">${dists.map((x) => `<button type="button" data-v="${esc(x[0])}" class="${d.district.includes(x[0]) ? 'on' : ''}">${esc(distLabel(x[0]))}${x[1] ? ` <small>${x[1]}</small>` : ''}</button>`).join('')}</div>
        <label class="toggle"><span>📣 ${esc(tr('f_ads'))}</span><input type="checkbox" id="fAds" ${d.ad_days ? 'checked' : ''}></label>
        <label class="toggle"><span>${esc(tr('f_phone'))}</span><input type="checkbox" id="fPhone" ${d.has_phone ? 'checked' : ''}></label>
        <div class="sticky"><div class="btns"><button class="btn light" type="button" id="fReset">${esc(tr('f_reset'))}</button><button class="btn coral" type="button" id="fApply">${esc(tr('f_apply'))}</button></div></div>`;
      const mg = sh.body.querySelector('#fMgr');
      if (mg) mg.addEventListener('change', () => { d.assigned_to = mg.value ? Number(mg.value) : null; if (d.assigned_to) { d.mine = false; d.free = false; } draw(); });
      sh.body.querySelector('#fPhone').addEventListener('change', (e) => { d.has_phone = e.target.checked; });
      sh.body.querySelector('#fAds').addEventListener('change', (e) => { d.ad_days = e.target.checked ? AD_DAYS : null; });
      sh.body.querySelector('#fReset').addEventListener('click', () => { const s = d.sort, q = d.q; Object.assign(d, blankFilters(), { sort: s, q }); haptic('select'); draw(); });
      sh.body.querySelector('#fApply').addEventListener('click', () => { S.f = d; closeSheet(sh); filtersChanged(); });
    };
    sh.body.addEventListener('click', (e) => {
      const b = e.target.closest('[data-v]'); if (!b) return;
      const g = b.closest('[data-g]'); if (!g) return;
      const v = b.dataset.v, k = g.dataset.g;
      if (k === 'whose') { d.mine = v === 'mine'; d.free = v === 'free'; if (v !== 'all') d.assigned_to = null; }
      else if (k === 'fresh') d.fresh_days = v ? Number(v) : null;
      else { const a = d[k]; const i = a.indexOf(v); if (i >= 0) a.splice(i, 1); else a.push(v); }
      haptic('select');
      const y = sh.ov.querySelector('.sheet').scrollTop;
      draw();
      sh.ov.querySelector('.sheet').scrollTop = y;
    });
    draw();
  }

  // ===================================================================
  // Business card (sheet)
  // ===================================================================
  // opts.then(business) after the first draw; opts.onChange() after every action taken in the sheet (the basket list
  // under it reloads)
  async function openBusiness(id, opts) {
    opts = opts || {};
    const sh = sheet(tr('loading'), `<div class="skc"><div class="sk" style="height:52px;width:60%"></div><div class="sk" style="height:12px"></div><div class="sk" style="height:12px;width:80%"></div></div>${skel(1)}`);
    let mini = null;
    sh.cleanup.push(() => { if (mini) { try { mini.remove(); } catch (e) { /* ignore */ } mini = null; } });
    const load = async () => {
      const body = { id };
      if (S.geo) { body.lat = +S.geo.lat.toFixed(6); body.lon = +S.geo.lon.toFixed(6); }
      try { return await api('business', body); } catch (e) { haptic('error'); toast(errText(e)); return null; }
    };
    let d = await load();
    if (!d) { closeSheet(sh); return; }
    const reload = async (fresh) => {
      if (fresh && fresh.business) patchBiz(fresh.business);
      const nd = await load();
      if (nd && S.sheets.includes(sh)) { d = nd; patchBiz(d.business); draw(); }
      refreshMe();
      if (opts.onChange) opts.onChange();
    };
    const draw = () => {
      if (mini) { try { mini.remove(); } catch (e) { /* ignore */ } mini = null; }
      const b = d.business, owner = isOwner();
      const mine = b.assigned_to === S.me.tg_id, free = b.assigned_to == null;
      sh.setTitle(uzq(b.name));
      const hot = isHot(b), reasons = reasonsOf(b);
      // a link is drawn only for an http(s) address (seed data is not validated like API input)
      const link = (url, text) => (isHttp(url) ? `<a href="#" data-link="${esc(url)}">${esc(text)}</a>` : esc(text));
      const kv = [];
      // a raw OSM tag ("amenity=cafe") is not shown as a subcategory
      kv.push([tr('b_category'), `${catEmoji(b.category)} ${esc(catLabel(b.category))}${b.subcategory && !/^[a-z_:]+=/i.test(b.subcategory) ? ` <span class="muted">(${esc(b.subcategory)})</span>` : ''}`]);
      if (b.address) kv.push([tr('b_address'), esc(uzq(b.address))]);
      if (b.landmark) kv.push([tr('b_landmark'), esc(uzq(b.landmark))]);
      if (b.district) kv.push([tr('b_district'), esc(distLabel(b.district))]);
      if (b.phone) kv.push([tr('b_phone'), `<a href="tel:${esc(b.phone)}" data-call2="${esc(b.phone)}">${esc(fmtPhone(b.phone))}</a>`]);
      if (b.phone2) kv.push([tr('b_phone2'), `<a href="tel:${esc(b.phone2)}" data-call2="${esc(b.phone2)}">${esc(fmtPhone(b.phone2))}</a>`]);
      if (b.instagram) kv.push([tr('b_instagram'), link(`https://instagram.com/${encodeURIComponent(b.instagram)}`, '@' + b.instagram)]);
      if (b.telegram) kv.push([tr('b_telegram'), link(/^t\.me\//i.test(b.telegram) ? 'https://' + b.telegram : 'https://t.me/' + encodeURIComponent(b.telegram), /^t\.me\//i.test(b.telegram) ? b.telegram : '@' + b.telegram)]);
      if (b.website) kv.push([tr('b_website'), link(b.website, b.website.replace(/^https?:\/\//i, ''))]);
      if (b.opening_hours) kv.push([tr('b_hours'), esc(fmtHours(b.opening_hours))]);
      if (b.fresh_at) kv.push([tr(isFuture(b) ? 'b_opens' : OPENED_BASIS.includes(b.fresh_basis) ? 'b_opened' : 'b_seen'), `${esc(fmtDateKey(b.fresh_at))} <span class="muted">(${esc(lbl('basis', b.fresh_basis))})</span>`]);
      kv.push([tr('b_source'), `${esc(lbl('source', b.source))}${isHttp(b.source_url) ? ` · ${link(b.source_url, tr('b_source_link'))}` : ''}`]);
      kv.push([tr('b_confidence'), esc(lbl('conf', b.confidence))]);
      if (b.lat != null && b.geo_precision !== 'exact') kv.push([tr('b_geo'), `<span class="approx">${esc(tr('approx'))}</span> ${esc(lbl('geo', b.geo_precision))}`]);
      if (b.is_chain) kv.push([tr('b_chain'), '✓']);
      // signals: own label, else the reason label of the same code, else not shown (never a raw code)
      const sig = [...new Set((b.signals || []).map((x) => (I.ENUM.signal[x] ? lbl('signal', x) : I.ENUM.reason[x] ? lbl('reason', x) : '')).filter(Boolean))];
      if (sig.length) kv.push([tr('b_signals'), esc(sig.join(', '))]);
      // the OSM pipeline's evidence is English technical text: only the owner sees it
      if (b.evidence && (owner || b.source !== 'osm')) kv.push([tr('b_evidence'), esc(b.evidence)]);
      if (b.notes) kv.push([tr('b_notes'), `<span style="white-space:pre-wrap">${esc(b.notes)}</span>`]);
      kv.push([tr('b_assigned'), free ? esc(tr('b_free')) : esc(mine ? `${tr('you')} (${b.assigned_name || ''})` : b.assigned_name || 'ID ' + b.assigned_to)]);
      const acts = [];
      if (free && !owner) acts.push(['claim', 'hand', tr('b_claim'), 'coral']);
      if (!free && (mine || owner)) acts.push(['release', 'undo', tr('b_release'), 'light']);
      if (owner) acts.push(['assign', 'users', tr('b_assign'), free ? 'coral' : 'light']);
      acts.push(['visit', 'walk', tr('b_visit'), 'light'], ['calllog', 'phone', tr('b_call_log'), 'light'], ['meeting', 'cal', tr('b_meeting'), 'light'], ['deal', 'deal', tr('b_deal'), 'light']);
      // status and data of a free business change only after claiming it (API §7.8–7.9)
      const holds = owner || mine;
      if (holds) acts.push(['status', 'flag', tr('b_status'), 'light']);
      acts.push(['note', 'note', tr('b_note'), 'light']);
      if (holds) acts.push(['edit', 'edit', tr('b_edit'), 'light']);
      // the visit basket (BASKET_CONTRACT §3.6): the active item, shown to a planner and to its manager (null for others);
      // the contract puts it next to `business` in the response — read inside the business object too, to be safe
      const bk = d.basket !== undefined ? d.basket : b.basket || null;
      const planner = isPlanner(), bkMine = !!bk && bk.manager_id === S.me.tg_id;
      const bkHtml = bk ? `<div class="box soft"><div><b>${esc(bkMine ? tr('bk_in_mine') : tr('bk_in', { name: bk.manager_name || '' }))}</b>
          ${bk.note ? `<p style="color:var(--ink2);white-space:pre-wrap;overflow-wrap:anywhere;margin-top:4px">📝 ${esc(bk.note)}</p>` : ''}
          <p style="margin-top:2px">${esc(bk.added_by_name ? tr('bk_added_by', { name: bk.added_by_name, when: fmtWhen(bk.created_at) }) : fmtWhen(bk.created_at))}</p></div>
          ${bkMine || planner ? `<div class="btns">${bkMine ? `<button class="btn sm good" type="button" id="bsBkDone">${esc(tr('bk_done'))}</button>` : ''}${planner ? `<button class="btn sm danger" type="button" id="bsBkRm">${esc(tr('bk_remove'))}</button>` : ''}</div>` : ''}</div>`
        : planner && b.status !== 'yopiq' ? `<button class="btn line" type="button" id="bsBkAdd">${esc(tr('bk_add'))}</button>` : '';
      sh.body.innerHTML = `
        <div class="bs-head"><span class="emo">${catEmoji(b.category)}</span><div class="grow"><div class="tags">${statusTag(b.status)}${assignTag(b)}${b.distance_m != null ? `<span class="tag">📍 ${esc(fmtDist(b.distance_m))}</span>` : ''}</div>
          ${b.fresh_at ? `<div class="fresh ${hot ? 'hot' : ''}" style="margin-top:6px">${hot ? `<span class="newb" title="${esc(tr('fresh_new'))}">🔥</span> ` : ''}${esc(freshText(b))}</div>` : ''}</div></div>
        <div class="box"><div class="scorebig"><div class="num">${b.score}<small>${esc(tr('score'))}</small></div><div class="grow"><div class="bar"><i class="${scoreCls(b.score)}" style="width:${Math.max(2, b.score)}%"></i></div></div></div>
          ${reasons.length ? `<div class="tags">${reasons.map((r) => `<span class="tag ${NEG.includes(r) ? 'bad' : r.startsWith('fresh') || r === 'opening_soon' ? 'coral' : ''}">${esc(lbl('reason', r))}</span>`).join('')}</div>` : ''}</div>
        <div class="btns">
          ${b.phone ? `<a class="btn coral" href="tel:${esc(b.phone)}" id="bsCall">${ic('phone', 18)} ${esc(tr('call'))}</a>` : `<span class="btn light off">${esc(tr('no_phone'))}</span>`}
          ${b.lat != null ? `<button class="btn" type="button" id="bsYa">${ic('route', 18)} ${esc(tr('route'))}</button>` : ''}
          ${b.phone ? `<button class="iconbtn" type="button" id="bsCopy" aria-label="${esc(tr('copy'))}" style="width:48px;height:48px">${ic('copy', 18)}</button>` : ''}
        </div>
        ${adSection(b)}
        ${bkHtml}
        <div class="actgrid">${acts.map((a) => `<button class="btn ${a[3]}" type="button" data-act="${a[0]}">${ic(a[1])}<span>${esc(a[2])}</span></button>`).join('')}</div>
        ${free && !owner ? `<p class="hint">${esc(tr('b_free_hint'))}</p>` : ''}
        <div class="box"><div class="kv">${kv.map((r) => `<div><span>${esc(r[0])}</span><b>${r[1]}</b></div>`).join('')}</div></div>
        ${b.lat != null ? `<div class="minimap" id="bsMap" role="img" aria-label="${esc(tr('b_map_hint'))}"></div><div class="btns"><button class="btn line sm" type="button" id="bsYaPin">${esc(tr('b_yandex'))}</button><button class="btn line sm" type="button" id="bsGo">${esc(tr('b_google'))}</button></div>` : ''}
        ${d.meetings.length ? `<div class="box"><h3>${esc(tr('b_meetings'))}</h3><div class="list">${d.meetings.map((m) => `<button class="it" type="button" data-meet="${m.id}"><div class="t"><b>${esc(fmtWhen(m.starts_at))}</b><small>${esc([m.place, m.purpose, owner ? m.manager_name : ''].filter(Boolean).join(' · ') || tr('minutes', { n: m.duration_min }))}</small></div>${m.needs_result ? `<span class="tag coral">${esc(tr('needs_result'))}</span>` : mstTag(m.status)}</button>`).join('')}</div></div>` : ''}
        ${d.deals.length ? `<div class="box"><h3>${esc(tr('b_deals'))}</h3><div class="list">${d.deals.map((x) => `<button class="it" type="button" data-deal="${x.id}"><div class="t"><b>${esc(x.title)}</b><small>${x.amount ? esc(money(x.amount)) : esc(tr('d_amount_none'))}${owner ? ' · ' + esc(x.manager_name || '') : ''}</small></div>${stageTag(x.stage)}</button>`).join('')}</div></div>` : ''}
        <div class="box"><h3>${esc(tr('b_timeline'))}</h3>${d.activity.length ? `<div class="tl">${d.activity.map(tlRow).join('')}</div>` : `<p>${esc(tr('b_timeline_empty'))}</p>`}</div>`;
      const q = (s) => sh.body.querySelector(s);
      if (q('#bsCall')) q('#bsCall').addEventListener('click', (e) => onCall(b, e));
      if (q('#bsCopy')) q('#bsCopy').addEventListener('click', () => copyText(b.phone, tr('copied_phone', { phone: fmtPhone(b.phone) }), fmtPhone(b.phone)));
      if (q('#bsYa')) q('#bsYa').addEventListener('click', () => goRoute(b));
      if (q('#bsYaPin')) q('#bsYaPin').addEventListener('click', () => openLink(yandexPin(b)));
      if (q('#bsGo')) q('#bsGo').addEventListener('click', () => openLink(googleRoute(b)));
      if (q('#bsBkAdd')) q('#bsBkAdd').addEventListener('click', () => openBasketAdd(b, reload));
      if (q('#bsBkDone')) q('#bsBkDone').addEventListener('click', async (e) => { const r = await busy(e.currentTarget, () => api('basket_done', { id: bk.id })); if (!r) return; haptic('success'); toast(tr(r.already ? 'bk_done_already' : 'bk_done_ok')); reload(); });
      if (q('#bsBkRm')) q('#bsBkRm').addEventListener('click', async (e) => { const r = await busy(e.currentTarget, () => api('basket_remove', { id: bk.id })); if (!r) return; haptic('success'); toast(tr(r.already ? 'bk_rm_already' : 'bk_removed')); reload(); });
      if (q('#bsMap')) {
        loadLeaflet().then((LF) => {
          const el = q('#bsMap');
          if (!el || !S.sheets.includes(sh)) return;
          mini = LF.map(el, { zoomControl: false, dragging: false, scrollWheelZoom: false, doubleClickZoom: false, boxZoom: false, keyboard: false, touchZoom: false, tap: false, attributionControl: true }).setView([b.lat, b.lon], b.geo_precision === 'exact' ? 16 : b.geo_precision === 'street' ? 15 : 13);
          LF.tileLayer(TILES, { maxZoom: 19, attribution: OSM_ATTR }).addTo(mini);
          mini.attributionControl.setPrefix(false);
          if (b.geo_precision === 'exact') LF.circleMarker([b.lat, b.lon], { radius: 9, color: '#fff', weight: 3, fillColor: '#FF5A3C', fillOpacity: 1 }).addTo(mini);
          else LF.circle([b.lat, b.lon], { radius: b.geo_precision === 'street' ? 250 : b.geo_precision === 'district' ? 1500 : 4000, color: '#FF5A3C', weight: 2, dashArray: '4 4', fillOpacity: 0.12 }).addTo(mini);
          el.addEventListener('click', () => openLink(yandexPin(b)));
        }).catch(() => { const el = q('#bsMap'); if (el) el.remove(); });
      }
      sh.body.querySelectorAll('[data-link]').forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); openLink(a.dataset.link); }));
      sh.body.querySelectorAll('[data-adpost]').forEach((x) => x.addEventListener('click', () => { const a = adsOf(b)[+x.dataset.adpost]; if (a) { haptic('light'); openLink(a.url); } }));
      sh.body.querySelectorAll('[data-call2]').forEach((a) => a.addEventListener('click', (e) => { copyText(a.dataset.call2, tr('copied_phone', { phone: fmtPhone(a.dataset.call2) }), fmtPhone(a.dataset.call2)); S.pendingCall = { id: b.id, name: b.name, category: b.category, at: Date.now() }; if (MOCK) e.preventDefault(); }));
      sh.body.querySelectorAll('[data-meet]').forEach((x) => x.addEventListener('click', () => openMeeting(+x.dataset.meet, null, reload)));
      sh.body.querySelectorAll('[data-deal]').forEach((x) => x.addEventListener('click', () => openDeal(+x.dataset.deal, d.deals.find((y) => y.id === +x.dataset.deal), reload)));
      sh.body.querySelector('.actgrid').addEventListener('click', (e) => {
        const a = e.target.closest('[data-act]'); if (!a) return;
        const k = a.dataset.act;
        if (k === 'claim') claimBiz(b, a, reload);
        else if (k === 'release') releaseBiz(b, reload);
        else if (k === 'assign') openAssign(b, reload);
        else if (k === 'visit') openVisit(b, 'tashrif', reload);
        else if (k === 'calllog') openVisit(b, 'qongiroq', reload);
        else if (k === 'note') openNote(b, reload);
        else if (k === 'status') openStatus(b, reload);
        else if (k === 'meeting') openMeetingForm({ business: b, after: reload });
        else if (k === 'deal') openDealForm({ business: b, after: reload });
        else if (k === 'edit') openBizForm(b, reload);
      });
    };
    draw();
    if (opts.then) opts.then(d.business);
  }
  // the sheet section «Blogerlardagi reklama»: every stored ad, newest first (blogger, name, followers / date, kind);
  // a row with an http(s) post link opens it
  function adSection(b) {
    const ads = adsOf(b);
    if (!ads.length) return '';
    const rows = ads.map((a, i) => {
      const who = a.blogger ? '@' + a.blogger : tr('ad_blogger');
      const l1 = [a.blogger_name, a.followers != null ? fmtFollowers(a.followers) : ''].filter(Boolean).join(' · ');
      const l2 = [a.date ? fmtDateKey(a.date) : '', a.kind && I.ENUM.adkind[a.kind] ? lbl('adkind', a.kind) : ''].filter(Boolean).join(' · ');
      const inner = `<div class="t"><b>${esc(who)}</b>${l1 ? `<small>${esc(l1)}</small>` : ''}${l2 ? `<small>${esc(l2)}</small>` : ''}</div>`;
      return isHttp(a.url)
        ? `<button class="it" type="button" data-adpost="${i}" title="${esc(tr('ad_open'))}">${inner}<span class="adgo">${ic('ext', 18)}</span></button>`
        : `<div class="it">${inner}</div>`;
    }).join('');
    return `<div class="box adbox"><h3>📣 ${esc(tr('ad_title'))}</h3><div class="list">${rows}</div><p class="hint">${esc(tr('ad_src'))}</p></div>`;
  }
  function tlRow(a) {
    const who = a.manager_name ? esc(a.manager_name) + ' · ' : '';
    const when = `<small>${who}${esc(fmtWhen(a.created_at))}</small>`;
    let icon = '📝', head = esc(lbl('kind', a.kind));
    if (a.kind === 'tashrif') { icon = '🚶'; head += a.outcome ? ` · <b>${esc(lbl('outcome', a.outcome))}</b>` : ''; }
    else if (a.kind === 'qongiroq') { icon = '📞'; head += a.outcome ? ` · <b>${esc(lbl('outcome', a.outcome))}</b>` : ''; }
    else if (a.kind === 'holat') {
      icon = '🔄';
      head = esc(tr('tl_status', { from: lbl('status', a.meta && a.meta.from), to: lbl('status', a.meta && a.meta.to) }));
      if (a.meta && a.meta.via) head += ` <span class="muted">(${esc(lbl('via', a.meta.via))})</span>`;
    } else if (a.kind === 'tayinlandi') {
      icon = '👤';
      const m = a.meta || {};
      // a manager gets these rows without the from/to ids (API §6): "released" = no assignee name either
      head = m.to == null && !m.to_name ? esc(tr('tl_released')) : esc(tr('tl_assigned', { to: m.to_name || 'ID ' + m.to }));
      if (m.via) head += ` <span class="muted">(${esc(lbl('via', m.via))})</span>`;
    }
    return `<div><span class="ti">${icon}</span><div class="tb">${head}${when}${a.text ? `<p>${esc(a.text)}</p>` : ''}</div></div>`;
  }

  // ---------- business actions ----------
  async function claimBiz(b, btn, after) {
    const r = await busy(btn, () => api('business_claim', { id: b.id }));
    if (!r) return;
    haptic('success');
    toast(r.already ? tr('claim_already') : tr('claim_ok'));
    after(r);
  }
  async function releaseBiz(b, after) {
    if (!(await ask(tr('release_q'), tr('b_release'), true))) return;
    const r = await busy(null, () => api('business_release', { id: b.id }));
    if (!r) return;
    haptic('success');
    toast(r.already ? tr('release_already') : tr('release_ok'));
    after(r);
  }
  async function openAssign(b, after) {
    const sh = sheet(tr('a_title'), '<div class="spin" style="margin:20px auto"></div>');
    const list = (await ensureManagers(true)).filter((m) => m.status === 'faol');
    if (!S.sheets.includes(sh)) return;
    sh.body.innerHTML = `<div class="radios">
      <button type="button" data-m="" class="${b.assigned_to == null ? 'on' : ''}"><span>${esc(tr('a_nobody'))}</span>${b.assigned_to == null ? ic('check', 18) : ''}</button>
      ${list.map((m) => `<button type="button" data-m="${m.tg_id}" class="${b.assigned_to === m.tg_id ? 'on' : ''}"><span>${esc(dispName(m))}${m.role === 'owner' ? ` <span class="tag">${esc(tr('mg_owner'))}</span>` : ''} <small class="muted">· ${esc(tr('mg_info', { n: m.assigned_count, d: m.open_deals }).split(' · ')[0])}</small></span>${b.assigned_to === m.tg_id ? ic('check', 18) : ''}</button>`).join('')}
    </div>${list.length ? '' : `<p class="hint">${esc(tr('a_none'))}</p>`}`;
    sh.body.addEventListener('click', async (e) => {
      const x = e.target.closest('[data-m]'); if (!x) return;
      const id = x.dataset.m ? Number(x.dataset.m) : null;
      const r = await busy(x, () => api('business_assign', { id: b.id, manager_id: id }));
      if (!r) return;
      haptic('success'); closeSheet(sh);
      toast(r.already ? tr('a_already') : tr('a_ok'));
      after(r);
    });
  }
  function openVisit(b, kind, after) {
    const st = { kind: kind || 'tashrif', outcome: '', loc: kind !== 'qongiroq' };
    const sh = sheet(st.kind === 'qongiroq' ? tr('v_title_call') : tr('v_title'), '');
    let note = '';
    const draw = () => {
      sh.setTitle(st.kind === 'qongiroq' ? tr('v_title_call') : tr('v_title'));
      sh.body.innerHTML = `<p class="muted" style="margin:0">${catEmoji(b.category || 'boshqa')} <b style="color:var(--ink)">${esc(uzq(b.name))}</b></p>
        <div class="seg" id="vKind"><button type="button" data-k="tashrif" class="${st.kind === 'tashrif' ? 'on' : ''}">🚶 ${esc(lbl('kind', 'tashrif'))}</button><button type="button" data-k="qongiroq" class="${st.kind === 'qongiroq' ? 'on' : ''}">📞 ${esc(lbl('kind', 'qongiroq'))}</button></div>
        <div class="sec">${esc(tr('v_outcome'))}</div>
        <div class="results" id="vOut">${OUTCOMES.map((o) => `<button type="button" data-o="${o}" class="${o === 'qiziqdi' ? 'good' : o === 'rad' ? 'bad' : ''} ${st.outcome === o ? 'on' : ''}">${esc(lbl('outcome', o))}</button>`).join('')}</div>
        <textarea class="in" id="vText" maxlength="1000" placeholder="${esc(tr('v_note_ph'))}">${esc(note)}</textarea>
        ${st.kind === 'tashrif' ? `<label class="toggle"><span>📍 ${esc(tr('v_loc'))}<small>${esc(tr('loc_notice'))}</small></span><input type="checkbox" id="vLoc" ${st.loc ? 'checked' : ''}></label>` : ''}
        <button class="btn coral" type="button" id="vSave">${esc(tr('save'))}</button>`;
      const q = (s) => sh.body.querySelector(s);
      q('#vText').addEventListener('input', (e) => { note = e.target.value; });
      q('#vKind').addEventListener('click', (e) => { const x = e.target.closest('[data-k]'); if (x && x.dataset.k !== st.kind) { st.kind = x.dataset.k; st.loc = st.kind === 'tashrif'; haptic('select'); draw(); } });
      q('#vOut').addEventListener('click', (e) => { const x = e.target.closest('[data-o]'); if (!x) return; st.outcome = x.dataset.o; haptic('select'); sh.body.querySelectorAll('#vOut button').forEach((y) => y.classList.toggle('on', y === x)); });
      if (q('#vLoc')) q('#vLoc').addEventListener('change', (e) => { st.loc = e.target.checked; });
      q('#vSave').addEventListener('click', async (e) => {
        if (!st.outcome) { haptic('error'); toast(tr('v_need_outcome')); return; }
        const btn = e.currentTarget;
        const r = await busy(btn, async () => {
          const body = { business_id: b.id, kind: st.kind, outcome: st.outcome, text: note.trim() || null };
          if (st.kind === 'tashrif' && st.loc) { const p = await getLocation(true); if (p) { body.lat = +p.lat.toFixed(6); body.lon = +p.lon.toFixed(6); } }
          return api('activity_add', body);
        });
        if (!r) return;
        haptic('success'); closeSheet(sh);
        toast(st.kind === 'qongiroq' ? tr('v_ok_call') : tr('v_ok'));
        if (S.callLog && S.callLog.id === b.id) { S.callLog = null; if (S.tab === 'biz') renderListPart(); }
        if (after) after(r); else { patchBiz(r.business); refreshMe(); }
      });
    };
    draw();
  }
  function openNote(b, after) {
    const sh = sheet(tr('n_title'), `<textarea class="in" id="nText" maxlength="1000" style="min-height:120px" placeholder="${esc(tr('n_ph'))}"></textarea><button class="btn coral" type="button" id="nSave">${esc(tr('save'))}</button>`);
    const ta = sh.body.querySelector('#nText');
    setTimeout(() => ta.focus(), 250);
    sh.body.querySelector('#nSave').addEventListener('click', async (e) => {
      const text = ta.value.trim();
      if (!text) { haptic('error'); toast(tr('n_need')); return; }
      const r = await busy(e.currentTarget, () => api('activity_add', { business_id: b.id, kind: 'izoh', text }));
      if (!r) return;
      haptic('success'); closeSheet(sh); toast(tr('n_ok')); after(r);
    });
  }
  function openStatus(b, after) {
    let pick = b.status;
    const sh = sheet(tr('st_title'), `<div class="radios" id="stList">${STATUSES.map((s) => `<button type="button" data-s="${s}" class="${s === pick ? 'on' : ''}" ${s === 'mijoz' && !isOwner() ? 'disabled' : ''}><span>${statusTag(s)}</span>${s === pick ? ic('check', 18) : ''}</button>`).join('')}</div>
      ${isOwner() ? '' : `<p class="hint">${esc(tr('st_mijoz_hint'))}</p>`}
      <textarea class="in" id="stNote" maxlength="1000" placeholder="${esc(tr('st_note_ph'))}"></textarea>
      <button class="btn coral" type="button" id="stSave">${esc(tr('save'))}</button>`);
    sh.body.querySelector('#stList').addEventListener('click', (e) => {
      const x = e.target.closest('[data-s]'); if (!x || x.disabled) return;
      pick = x.dataset.s; haptic('select');
      sh.body.querySelectorAll('#stList button').forEach((y) => { y.classList.toggle('on', y === x); const c = y.querySelector('svg'); if (c) c.remove(); });
      x.insertAdjacentHTML('beforeend', ic('check', 18));
    });
    sh.body.querySelector('#stSave').addEventListener('click', async (e) => {
      if (pick === b.status) { closeSheet(sh); toast(tr('st_same')); return; }
      const r = await busy(e.currentTarget, () => api('business_status', { id: b.id, status: pick, note: sh.body.querySelector('#stNote').value.trim() || null }));
      if (!r) return;
      haptic('success'); closeSheet(sh); toast(tr('st_ok')); after(r);
    });
  }

  // ---------- add / edit a business ----------
  async function openBizForm(existing, after) {
    const edit = !!existing;
    const owner = isOwner();
    if (owner && !edit) await ensureManagers();
    const v = edit ? {
      name: existing.name, category: existing.category, phone: existing.phone ? existing.phone.replace(/^\+998/, '') : '', landmark: existing.landmark || '', address: existing.address || '',
      district: existing.district || '', instagram: existing.instagram || '', notes: existing.notes || '', loc: existing.lat != null ? { lat: existing.lat, lon: existing.lon } : null,
    } : { name: '', category: '', phone: '', landmark: '', address: '', district: '', instagram: '', notes: '', loc: null, isNew: true, opened: '', claim: true, assign: '' };
    const sh = sheet(edit ? tr('edit_title') : tr('add_title'), '');
    const draw = () => {
      sh.body.innerHTML = `
        ${edit ? '' : `<p class="hint">${esc(tr('add_hint'))}</p>`}
        <label class="f">${esc(tr('fl_name'))}<input class="in" id="aName" maxlength="120" autocomplete="off" value="${esc(v.name)}" placeholder="${esc(tr('fl_name_ph'))}"></label>
        <div class="f" style="display:flex;flex-direction:column;gap:5px;font-size:12.5px;color:var(--muted);font-weight:500">${esc(tr('fl_category'))}
          <div class="catgrid" id="aCat">${CATS.map((c) => `<button type="button" data-c="${c}" class="${v.category === c ? 'on' : ''}"><span>${catEmoji(c)}</span>${esc(catLabel(c))}</button>`).join('')}</div></div>
        <label class="f">${esc(tr('fl_phone'))}<input class="in" id="aPhone" type="tel" inputmode="tel" maxlength="20" autocomplete="off" value="${esc(v.phone)}" placeholder="90 000 00 00"></label>
        <label class="f">${esc(tr('fl_landmark'))}<input class="in" id="aLand" maxlength="200" value="${esc(v.landmark)}" placeholder="${esc(tr('fl_landmark_ph'))}"></label>
        <label class="f">${esc(tr('fl_address'))}<input class="in" id="aAddr" maxlength="200" value="${esc(v.address)}"></label>
        <label class="f">${esc(tr('fl_district'))}<select class="in" id="aDist"><option value="">${esc(tr('fl_district_none'))}</option>${DISTRICTS.map((x) => `<option value="${esc(x)}" ${v.district === x ? 'selected' : ''}>${esc(distLabel(x))}</option>`).join('')}</select></label>
        <div class="locbox" id="aLocBox"></div>
        <p class="hint" style="margin-top:-6px">📍 ${esc(tr('loc_notice'))}</p>
        <label class="f">${esc(tr('fl_instagram'))}<input class="in" id="aInsta" maxlength="80" autocomplete="off" value="${esc(v.instagram)}" placeholder="@"></label>
        ${edit ? '' : `<label class="toggle"><span>🔥 ${esc(tr('fl_new'))}<small>${esc(tr('fl_new_hint'))}</small></span><input type="checkbox" id="aNew" ${v.isNew ? 'checked' : ''}></label>
        ${v.isNew ? `<label class="f">${esc(tr('fl_opened_on'))} (${esc(tr('optional'))})<input class="in" id="aOpened" type="date" max="${todayKey()}" value="${esc(v.opened)}"></label>` : ''}`}
        <label class="f">${esc(tr('fl_notes'))}<textarea class="in" id="aNotes" maxlength="2000" placeholder="${esc(tr('fl_notes_ph'))}">${esc(v.notes)}</textarea></label>
        ${edit ? '' : owner ? `<label class="f">${esc(tr('fl_assign'))}<select class="in" id="aAssign"><option value="">${esc(tr('fl_assign_none'))}</option>${(S.mgrs || []).filter((m) => m.status === 'faol').map((m) => `<option value="${m.tg_id}" ${String(v.assign) === String(m.tg_id) ? 'selected' : ''}>${esc(dispName(m))}</option>`).join('')}</select></label>`
          : `<label class="toggle"><span>${esc(tr('fl_claim'))}</span><input type="checkbox" id="aClaim" ${v.claim ? 'checked' : ''}></label>`}
        <div class="sticky"><button class="btn coral" type="button" id="aSave">${esc(edit ? tr('save') : tr('add_submit'))}</button></div>`;
      const q = (s) => sh.body.querySelector(s);
      const bindVal = (id, k) => q(id).addEventListener('input', (e) => { v[k] = e.target.value; e.target.classList.remove('err'); });
      bindVal('#aName', 'name'); bindVal('#aPhone', 'phone'); bindVal('#aLand', 'landmark'); bindVal('#aAddr', 'address'); bindVal('#aInsta', 'instagram'); bindVal('#aNotes', 'notes');
      q('#aDist').addEventListener('change', (e) => { v.district = e.target.value; });
      q('#aCat').addEventListener('click', (e) => { const x = e.target.closest('[data-c]'); if (!x) return; v.category = x.dataset.c; haptic('select'); sh.body.querySelectorAll('#aCat button').forEach((y) => y.classList.toggle('on', y === x)); });
      if (q('#aNew')) q('#aNew').addEventListener('change', (e) => { v.isNew = e.target.checked; keep(draw); });
      if (q('#aOpened')) q('#aOpened').addEventListener('change', (e) => { v.opened = e.target.value; });
      if (q('#aClaim')) q('#aClaim').addEventListener('change', (e) => { v.claim = e.target.checked; });
      if (q('#aAssign')) q('#aAssign').addEventListener('change', (e) => { v.assign = e.target.value; });
      drawLoc();
      q('#aSave').addEventListener('click', (e) => save(e.currentTarget, false));
    };
    const inBox = (p) => p.lat >= 39.5 && p.lat <= 41.5 && p.lon >= 70 && p.lon <= 73.5;
    // the location row alone is redrawn (an automatic fix must not take the focus from a field being typed in)
    const drawLoc = () => {
      const box = sh.body.querySelector('#aLocBox');
      if (!box) return;
      box.innerHTML = `${ic('pin', 18)}<span class="grow" id="aLocTxt">${v.loc ? esc(tr('fl_loc_got', { lat: v.loc.lat.toFixed(5), lon: v.loc.lon.toFixed(5) })) + (v.loc.acc ? ' ' + esc(tr('fl_loc_acc', { n: Math.round(v.loc.acc) })) : '') : esc(tr('fl_loc_none'))}</span>
        ${v.loc ? `<button class="btn light sm" type="button" id="aLocX">${esc(tr('fl_loc_remove'))}</button>` : ''}<button class="btn sm" type="button" id="aLoc">${ic('target', 16)} ${esc(tr('fl_loc'))}</button>`;
      const x = box.querySelector('#aLocX');
      if (x) x.addEventListener('click', () => { v.loc = null; v.locTouched = true; drawLoc(); });
      box.querySelector('#aLoc').addEventListener('click', async (e) => {
        const btn = e.currentTarget; btn.disabled = true;
        S.geo = null; // a fresh fix for the business itself
        const p = await getLocation(true);
        btn.disabled = false;
        if (!p) { haptic('error'); toast(tr('fl_loc_fail')); return; }
        if (!inBox(p)) { haptic('error'); toast(tr('fl_loc_out')); return; }
        v.loc = { lat: +p.lat.toFixed(6), lon: +p.lon.toFixed(6), acc: p.acc };
        v.locTouched = true;
        haptic('success'); drawLoc();
      });
    };
    const keep = (fn) => { const el = sh.ov.querySelector('.sheet'), y = el.scrollTop; fn(); el.scrollTop = y; };
    const save = async (btn, force) => {
      const name = v.name.trim();
      if (name.length < 2) { haptic('error'); toast(tr('need_name')); const x = sh.body.querySelector('#aName'); x.classList.add('err'); x.focus(); return; }
      if (!v.category) { haptic('error'); toast(tr('need_category')); sh.body.querySelector('#aCat').scrollIntoView({ block: 'center' }); return; }
      const ph = normPhone(v.phone);
      if (ph === null) { haptic('error'); toast(tr('bad_phone')); sh.body.querySelector('#aPhone').classList.add('err'); return; }
      const body = {
        name, category: v.category, phone: ph || null, landmark: v.landmark.trim() || null, address: v.address.trim() || null,
        district: v.district || null, instagram: v.instagram.trim() || null, notes: v.notes.trim() || null,
      };
      if (v.loc) { body.lat = v.loc.lat; body.lon = v.loc.lon; } else if (edit && existing.lat != null) { body.lat = null; body.lon = null; }
      let r;
      if (edit) {
        const changed = { id: existing.id };
        Object.keys(body).forEach((k) => { const old = k === 'phone' ? existing.phone : existing[k]; if ((old == null ? null : old) !== body[k]) changed[k] = body[k]; });
        if (changed.lat !== undefined || changed.lon !== undefined) { changed.lat = body.lat === undefined ? null : body.lat; changed.lon = body.lon === undefined ? null : body.lon; }
        if (changed.lat != null) changed.geo_precision = 'exact'; // a GPS fix taken here is exact (API §7.8)
        r = await busy(btn, () => api('business_update', changed));
        if (!r) return;
        haptic('success'); closeSheet(sh); toast(tr('edit_ok'));
        if (after) after(r);
        return;
      }
      Object.assign(body, { is_new_opening: !!v.isNew, opened_on: v.isNew && v.opened ? v.opened : null, force: !!force });
      if (owner) body.assigned_to = v.assign ? Number(v.assign) : null; else body.claim = !!v.claim;
      btn.disabled = true;
      try { r = await api('business_add', body); }
      catch (e) {
        btn.disabled = false;
        if (e.code === 'duplicate') { haptic('warning'); dupSheet(e, () => save(btn, true)); return; }
        haptic('error'); toast(errText(e)); return;
      }
      btn.disabled = false;
      haptic('success'); closeSheet(sh); toast(tr('add_ok'));
      S.list.dirty = true; MAP.dirty = true;
      if (S.tab === 'biz') loadList(true);
      refreshMe();
      openBusiness(r.business.id);
    };
    draw();
    // the driver is standing at the business: take a quiet fix right away (no prompt; he can still change it)
    if (!edit) {
      getLocation(false).then((p) => {
        if (p && !v.loc && !v.locTouched && inBox(p) && S.sheets.includes(sh)) { v.loc = { lat: +p.lat.toFixed(6), lon: +p.lon.toFixed(6), acc: p.acc }; drawLoc(); }
      }).catch(() => { /* no location: the field stays empty */ });
    }
  }
  function dupSheet(e, force) {
    const sh = sheet(tr('dup_title'), `<p style="margin:0">${esc(e.duplicate_visible ? tr('dup_visible') : tr('dup_hidden'))}</p>
      <div class="btns">${e.duplicate_visible ? `<button class="btn light" type="button" id="dOpen">${esc(tr('dup_open'))}</button><button class="btn coral" type="button" id="dForce">${esc(tr('dup_force'))}</button>` : `<button class="btn light" type="button" id="dOk">${esc(tr('close'))}</button>`}</div>`);
    const q = (s) => sh.body.querySelector(s);
    if (q('#dOpen')) q('#dOpen').addEventListener('click', () => { closeSheet(sh); openBusiness(e.duplicate_id); });
    if (q('#dForce')) q('#dForce').addEventListener('click', () => { closeSheet(sh); force(); });
    if (q('#dOk')) q('#dOk').addEventListener('click', () => closeSheet(sh));
  }

  // ===================================================================
  // Savat — the visit basket (docs/BASKET_CONTRACT.md §4): the owner or an operator (manager with can_plan, together
  // "planners") puts businesses into a manager's basket; he drives through it nearest first, and a visit or
  // «✓ Bajarildi» closes the item
  // ===================================================================
  // the server knows baskets (me.counts.basket is there): against an older function none of the basket UI is drawn
  const basketOn = () => !!S.counts && typeof S.counts.basket === 'number';
  const isPlanner = () => basketOn() && (isOwner() || !!(S.me && S.me.can_plan));
  const SPIN = '<div class="spin" style="margin:20px auto"></div>';
  // the wide coral bar above the search on Bizneslar: the caller's own active items
  function drawBasketBar() {
    const el = $('bizBasket');
    if (!el) return;
    const n = basketOn() ? S.counts.basket : 0;
    el.innerHTML = n > 0 ? `<button class="btn coral bkbar" type="button" id="bizBasketBtn"><span>🧺 ${esc(tr('bk_word'))} · ${n}</span>${ic('chev', 18)}</button>` : '';
  }
  // The basket sheet: the caller's own or (planner) any manager's. The server sorts: nearest first when the app sends its
  // location (own basket only: another manager's is not driven from here), else in the order added; the app keeps the
  // items without coordinates last either way. Planner: «Olib tashlash»; the basket's manager: «✓ Bajarildi»; both for
  // a planner's own basket.
  async function openBasket(mid, after) {
    const planner = isPlanner();
    const target = planner && mid ? mid : S.me.tg_id;
    const own = target === S.me.tg_id;
    const sh = sheet('🧺 ' + tr('bk_word'), SPIN);
    let items = [], name = '', near = false, seq = 0;
    const has = (k) => !!k.business && k.business.lat != null;
    const syncCount = () => { if (own && basketOn() && items.length < 200 && S.counts.basket !== items.length) { S.counts.basket = items.length; renderTabs(); } };
    const load = async () => {
      const s = ++seq;
      const p = own ? (await Promise.race([getLocation(false).catch(() => null), sleep(1500)])) || S.geo : null;
      const body = planner ? { manager_id: target } : {};
      if (p) { body.lat = +p.lat.toFixed(6); body.lon = +p.lon.toFixed(6); }
      let r;
      try { r = await api('basket', body); } catch (e) {
        if (s !== seq || !S.sheets.includes(sh)) return;
        if (items.length) toast(errText(e)); else sh.body.innerHTML = errBox('bkRetry');
        return;
      }
      if (s !== seq || !S.sheets.includes(sh)) return;
      const all = (r.items || []).filter((k) => k && k.business);
      items = all.filter(has).concat(all.filter((k) => !has(k)));
      near = !!p;
      const dv = (r.drivers || []).find((x) => x.tg_id === target);
      if (dv) name = dispName(dv);
      syncCount();
      draw();
    };
    const row = (k) => {
      const b = k.business;
      const place = [b.address, b.landmark].filter(Boolean).map((x) => esc(uzq(x))).concat(b.district ? [esc(distLabel(b.district))] : []).join(' · ');
      const where = b.lat == null ? `<span class="approx">${esc(tr('bk_no_addr'))}</span>`
        : `${b.distance_m != null ? `<b>${esc(fmtDist(b.distance_m))}</b>` : ''}${b.geo_precision !== 'exact' ? ` <span class="approx">${esc(tr('approx'))}</span>` : ''}`;
      return `<article class="bc" data-bk="${k.id}">
        <div class="bc-top"><span class="emo" aria-hidden="true">${catEmoji(b.category)}</span>
          <div class="bc-t"><span class="bc-name">${esc(uzq(b.name))}</span>${adFresh(b) ? `<div class="bc-sub"><span class="tag coral">📣 ${esc(tr('ad_badge'))}</span></div>` : ''}</div></div>
        ${place || where ? `<div class="addr">${ic('pin')}<span>${place}${place && where ? ' · ' : ''}${where}</span></div>` : ''}
        ${k.note ? `<div class="why" style="white-space:pre-wrap;overflow-wrap:anywhere">📝 ${esc(k.note)}</div>` : ''}
        <div class="bc-act bk-act">${has(k) ? `<button class="btn sm light" type="button" data-bkgo="${k.id}">${ic('route', 17)} ${esc(tr('bk_go'))}</button>` : ''}${own ? `<button class="btn sm good" type="button" data-bkdone="${k.id}">${esc(tr('bk_done'))}</button>` : ''}${planner ? `<button class="btn sm danger" type="button" data-bkrm="${k.id}">${esc(tr('bk_remove'))}</button>` : ''}</div>
      </article>`;
    };
    const draw = () => {
      sh.setTitle(`🧺 ${own ? tr('bk_word') : name || tr('bk_word')}${items.length ? ' · ' + items.length : ''}`);
      if (!items.length) { sh.body.innerHTML = emptyBox(tr('bk_empty_t'), tr(planner ? 'bk_empty_plan' : 'bk_empty_s')); return; }
      const pts = items.filter(has).length;
      sh.body.innerHTML = `${pts ? `<button class="btn coral" type="button" id="bkRoute">${esc(tr('bk_route'))}</button>` : ''}
        ${pts > 10 ? `<p class="hint">${esc(tr('bk_route_10'))}</p>` : ''}
        ${!own ? '' : near ? `<p class="hint">📍 ${esc(tr('bk_near'))}</p>` : `<p class="note" style="margin:0">📍 ${esc(tr('bk_no_geo'))} <button class="btn light sm" type="button" id="bkGeo">${esc(tr('bk_geo'))}</button></p>`}
        <div class="cards" style="margin-top:0">${items.map(row).join('')}</div>`;
    };
    // the item leaves the list at once; the server's own count follows (refreshMe)
    const drop = (k) => { items = items.filter((x) => x.id !== k.id); syncCount(); draw(); refreshMe(); if (after) after(); };
    sh.body.addEventListener('click', async (e) => {
      const get = (v) => items.find((k) => k.id === Number(v));
      if (e.target.closest('#bkRetry')) { sh.body.innerHTML = SPIN; load(); return; }
      if (e.target.closest('#bkGeo')) {
        if (geoSettings()) return;
        S.geo = null;
        if (await getLocation(true)) load(); else { haptic('error'); toast(tr('fl_loc_fail')); }
        return;
      }
      if (e.target.closest('#bkRoute')) { // up to 10 stops with coordinates, in list order
        const pts = items.filter(has).map((k) => k.business).slice(0, 10);
        if (!pts.length) return;
        haptic('light');
        if (pts.some((b) => b.geo_precision === 'district' || b.geo_precision === 'city')) toast(tr('route_approx'), null, 5000);
        openLink(yandexRouteMany(pts));
        return;
      }
      const go = e.target.closest('[data-bkgo]');
      if (go) { const k = get(go.dataset.bkgo); if (k) goRoute(k.business); return; }
      const dn = e.target.closest('[data-bkdone]');
      if (dn) {
        const k = get(dn.dataset.bkdone);
        const r = k && await busy(dn, () => api('basket_done', { id: k.id }));
        if (!r) return;
        haptic('success'); drop(k);
        // the natural next step after a stop: its visit result (a visit would also have closed the item by itself)
        toast(tr(r.already ? 'bk_done_already' : 'bk_done_ok'), r.already ? null : { label: tr('b_visit'), fn: () => openVisit(k.business, 'tashrif', null) });
        return;
      }
      const rm = e.target.closest('[data-bkrm]');
      if (rm) {
        const k = get(rm.dataset.bkrm);
        const r = k && await busy(rm, () => api('basket_remove', { id: k.id }));
        if (!r) return;
        haptic('success'); drop(k);
        toast(tr(r.already ? 'bk_rm_already' : 'bk_removed'));
        return;
      }
      const card = e.target.closest('[data-bk]');
      const k = card && get(card.dataset.bk);
      if (!k) return;
      // an operator keeps a manager's visibility (API §15): another driver's business would only answer not_yours
      if (!own && !isOwner()) { toast(tr('err_not_yours')); return; }
      openBusiness(k.business_id, { onChange: load });
    });
    load();
  }
  // the planner's «🧺 Savatga» in the business sheet: whose basket (the faol managers with their waiting items) + a note
  const BK_RESULT = { added: 'bk_r_added', moved: 'bk_r_moved', already: 'bk_r_already', assigned_other: 'bk_r_other', closed: 'bk_r_closed', not_found: 'err_not_found' };
  async function openBasketAdd(b, after) {
    const sh = sheet(tr('bk_pick_title'), SPIN);
    let list;
    try { list = (await api('basket', {})).drivers || []; } catch (e) { haptic('error'); toast(errText(e)); closeSheet(sh); return; }
    if (!S.sheets.includes(sh)) return;
    let pick = list.some((m) => m.tg_id === b.assigned_to) ? b.assigned_to : null;
    sh.body.innerHTML = `<p class="muted" style="margin:0">${catEmoji(b.category)} <b style="color:var(--ink)">${esc(uzq(b.name))}</b></p>
      ${list.length ? `<div class="radios" id="bkPick">${list.map((m) => `<button type="button" data-m="${m.tg_id}" class="${pick === m.tg_id ? 'on' : ''}"><span>${esc(dispName(m))}${m.tg_id === S.me.tg_id ? ` (${esc(tr('you'))})` : ''} <small class="muted">· ${esc(tr('bk_waiting', { n: m.waiting || 0 }))}</small></span>${pick === m.tg_id ? ic('check', 18) : ''}</button>`).join('')}</div>` : `<p class="hint">${esc(tr('a_none'))}</p>`}
      <p class="hint">${esc(tr(isOwner() ? 'bk_hint_owner' : 'bk_hint_op'))}</p>
      <textarea class="in" id="bkNote" maxlength="300" placeholder="${esc(tr('bk_note_ph'))}"></textarea>
      <button class="btn coral" type="button" id="bkSave">${esc(tr('bk_submit'))}</button>`;
    const q = (s) => sh.body.querySelector(s);
    if (q('#bkPick')) {
      q('#bkPick').addEventListener('click', (e) => {
        const x = e.target.closest('[data-m]'); if (!x) return;
        pick = Number(x.dataset.m); haptic('select');
        sh.body.querySelectorAll('#bkPick button').forEach((y) => { y.classList.toggle('on', y === x); const c = y.querySelector('svg'); if (c) c.remove(); });
        x.insertAdjacentHTML('beforeend', ic('check', 18));
      });
    }
    q('#bkSave').addEventListener('click', async (e) => {
      if (!pick) { haptic('error'); toast(tr('bk_need_driver')); return; }
      const body = { manager_id: pick, business_ids: [b.id] };
      const note = q('#bkNote').value.trim();
      if (note) body.note = note;
      const r = await busy(e.currentTarget, () => api('basket_add', body));
      if (!r) return;
      const code = ((r.results || [])[0] || {}).result;
      const ok = code === 'added' || code === 'moved' || code === 'already';
      haptic(ok ? 'success' : 'warning');
      toast(tr(BK_RESULT[code] || 'err_generic', { name: dispName(list.find((m) => m.tg_id === pick)) }), null, ok ? 0 : 5000);
      if (code === 'assigned_other') return; // the sheet stays: another manager (an operator: himself) can still be picked
      closeSheet(sh);
      after(r);
    });
  }
  // Profil → «🧺 Savatlar» (planners): every faol manager with his waiting items → his basket sheet
  function openDrivers() {
    const sh = sheet('🧺 ' + tr('bk_list'), SPIN);
    let seq = 0;
    const load = async () => {
      const s = ++seq;
      let r;
      try { r = await api('basket', {}); } catch (e) { if (s === seq && S.sheets.includes(sh)) sh.body.innerHTML = errBox('bkdRetry'); return; }
      if (s !== seq || !S.sheets.includes(sh)) return;
      const list = r.drivers || [];
      sh.body.innerHTML = list.length ? `<div class="box" style="padding-top:2px;padding-bottom:2px">${list.map((m) => `<button class="mrow" type="button" data-drv="${m.tg_id}"><span class="ava s">${esc(initial(dispName(m)))}</span><span class="t"><b>${esc(dispName(m))}${m.tg_id === S.me.tg_id ? ` (${esc(tr('you'))})` : ''}</b><small>${esc(tr('bk_drv_line', { n: m.waiting || 0, d: m.done_today || 0 }))}</small></span>${m.waiting ? `<span class="tag coral">🧺 ${m.waiting}</span>` : ''}${ic('chev', 18)}</button>`).join('')}</div>`
        : emptyBox(tr('a_none'), '');
    };
    sh.body.addEventListener('click', (e) => {
      if (e.target.closest('#bkdRetry')) { sh.body.innerHTML = SPIN; load(); return; }
      const x = e.target.closest('[data-drv]');
      if (x) openBasket(Number(x.dataset.drv), load);
    });
    load();
  }

  // ===================================================================
  // Xarita
  // ===================================================================
  const MAP = { inst: null, layer: null, meLayer: null, dirty: true, seq: 0, built: false, pts: [] };
  function renderMap() {
    const el = $('v-map');
    if (!el.dataset.built) {
      el.dataset.built = '1';
      el.innerHTML = `<div class="mapwrap"><div id="map"></div>
        <div class="map-top"><div class="chips" id="mapChips"></div><span class="pill" id="mapCount" hidden></span></div>
        <button class="map-fab leg" type="button" id="mapLegBtn" aria-label="">${ic('info', 22)}</button>
        <button class="map-fab loc" type="button" id="mapLocBtn" aria-label="">${ic('target', 22)}</button>
        <div class="legend" id="mapLegend" hidden></div>
        <div class="map-msg" id="mapMsg" hidden></div>
        <div class="map-card" id="mapCard" hidden></div></div>`;
      $('mapChips').addEventListener('click', (e) => { const b = e.target.closest('[data-q]'); if (!b) return; if (b.dataset.q === 'filters') openFilters(); else onQuickChip(b.dataset.q); });
      $('mapLegBtn').addEventListener('click', () => { $('mapLegend').hidden = !$('mapLegend').hidden; haptic('light'); });
      $('mapLocBtn').addEventListener('click', locateMe);
      $('mapCard').addEventListener('click', onMapCardClick);
    }
    renderMapChrome();
    loadLeaflet().then(() => {
      if (S.tab !== 'map') return;
      if (!MAP.inst) initMap(); else MAP.inst.invalidateSize();
      if (MAP.dirty) loadMapPoints();
    }).catch(() => mapMsg(tr('map_fail')));
  }
  function renderMapChrome() {
    if (!$('mapChips')) return;
    const n = activeFilterCount();
    // the filter chip first: at 390 px the last chips are off-screen
    $('mapChips').innerHTML = `<button type="button" class="chip ${n ? 'on' : ''}" data-q="filters">${ic('filter', 15)} ${esc(tr('filters'))}${n ? ` <span class="n">${n}</span>` : ''}</button>` + quickChips(false);
    $('mapLegBtn').setAttribute('aria-label', tr('map_legend'));
    $('mapLocBtn').setAttribute('aria-label', tr('map_me'));
    $('mapLegend').innerHTML = `<b>${esc(tr('map_legend'))}</b>
      <small>${esc(tr('lg_free'))}</small>
      <div><i style="background:#FF5A3C"></i>${esc(tr('lg_hot'))}</div><div><i style="background:#F5A524"></i>${esc(tr('lg_mid'))}</div><div><i style="background:#A1A1A6"></i>${esc(tr('lg_low'))}</div>
      <small>${esc(tr('lg_work'))}</small>
      ${PIN_STATUSES.map((s) => `<div><i style="background:${pinColor({ status: s })}"></i>${esc(lbl('status', s))}</div>`).join('')}
      <small></small>
      <div><i style="background:var(--surface);border-color:var(--ink);border-width:3px"></i>${esc(tr('lg_mine'))}</div>
      ${isOwner() ? `<div><i style="background:var(--surface);border-style:dashed;border-color:#6E6E73"></i>${esc(tr('lg_other'))}</div>` : ''}<div><i style="background:#FF5A3C;opacity:.45"></i>${esc(tr('lg_approx'))}</div><div><i class="me"></i>${esc(tr('lg_you'))}</div>`;
    if (MAP.pts) updateMapCount(MAP.last);
  }
  function mapMsg(text) { const m = $('mapMsg'); if (!m) return; m.textContent = text || ''; m.hidden = !text; }
  function initMap() {
    const LF = window.L;
    const c = S.geo || center();
    MAP.inst = LF.map('map', { zoomControl: false, preferCanvas: true, attributionControl: true, renderer: LF.canvas({ padding: 0.5, tolerance: 14 }) }).setView([c.lat, c.lon], 13);
    LF.tileLayer(TILES, { maxZoom: 19, attribution: OSM_ATTR }).addTo(MAP.inst);
    MAP.inst.attributionControl.setPrefix(false);
    MAP.layer = LF.layerGroup().addTo(MAP.inst);
    MAP.meLayer = LF.layerGroup().addTo(MAP.inst);
    MAP.inst.on('click', () => { $('mapCard').hidden = true; });
    if (S.geo) drawMe();
  }
  function drawMe() {
    const LF = window.L;
    if (!MAP.meLayer || !S.geo) return;
    MAP.meLayer.clearLayers();
    if (S.geo.acc && S.geo.acc < 3000) LF.circle([S.geo.lat, S.geo.lon], { radius: S.geo.acc, color: '#2463EB', weight: 1, fillOpacity: 0.08, interactive: false }).addTo(MAP.meLayer);
    LF.marker([S.geo.lat, S.geo.lon], { icon: LF.divIcon({ className: '', html: '<div class="me-dot"></div>', iconSize: [18, 18], iconAnchor: [9, 9] }), interactive: false, keyboard: false }).addTo(MAP.meLayer);
  }
  async function locateMe() {
    haptic('light');
    const p = await getLocation(true);
    if (!p) { toast(tr('geo_denied')); return; }
    if (MAP.inst) { drawMe(); MAP.inst.setView([p.lat, p.lon], Math.max(MAP.inst.getZoom(), 15)); }
  }
  async function loadMapPoints() {
    if (!MAP.inst) return;
    const seq = ++MAP.seq;
    MAP.dirty = false;
    mapMsg(tr('loading'));
    try {
      const r = await api('map_points', filterBody(true));
      if (seq !== MAP.seq) return;
      if (S.f.signal) {
        if (!S.foundIds) S.foundIds = new Set((await fetchFound()).map((x) => x.id));
        if (seq !== MAP.seq) return;
        r.points = r.points.filter((pt) => S.foundIds.has(pt.id)); r.total = r.points.length; r.capped = false;
      }
      MAP.pts = r.points; MAP.last = r;
      drawPoints(r.points);
      mapMsg(r.points.length ? '' : tr('map_none'));
      updateMapCount(r);
    } catch (e) {
      if (seq !== MAP.seq) return;
      MAP.dirty = true;
      mapMsg(isNet(e) ? tr('offline_short') : tr('map_fail'));
      toast(errText(e));
    }
  }
  function updateMapCount(r) {
    const el = $('mapCount');
    if (!el || !r) return;
    el.hidden = false;
    el.textContent = r.capped ? tr('map_capped', { n: r.points.length, total: r.total }) : tr('map_points', { n: r.total });
  }
  function drawPoints(pts) {
    const LF = window.L;
    MAP.layer.clearLayers();
    $('mapCard').hidden = true;
    const ink = inkColor(); // my pins: a thick ring in the text colour (black in light, white on the dark tiles)
    pts.slice().sort((a, b) => a.score - b.score).forEach((p) => {
      const mineP = p.assigned === 'me';
      const mk = LF.circleMarker([p.lat, p.lon], {
        radius: mineP ? 9 : 8, color: mineP ? ink : p.assigned === 'other' ? '#6E6E73' : '#ffffff', weight: mineP ? 3 : 2,
        dashArray: p.assigned === 'other' ? '3 3' : null, fillColor: pinColor(p), fillOpacity: p.approx ? 0.45 : 0.95, opacity: p.approx ? 0.75 : 1,
      });
      mk.on('click', (e) => { LF.DomEvent.stopPropagation(e); showMapCard(p); });
      mk.addTo(MAP.layer);
    });
  }
  function showMapCard(p) {
    haptic('light');
    const el = $('mapCard');
    $('mapLegend').hidden = true;
    el.dataset.id = p.id;
    el.innerHTML = `<div class="row" style="justify-content:flex-start;gap:10px"><span class="emo">${catEmoji(p.category)}</span><div class="grow"><b style="display:block;font-size:15px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(uzq(p.name))}</b>
      <div class="tags" style="margin-top:3px">${statusTag(p.status)}<span class="tag ${p.score >= 70 ? 'coral' : ''}">⭐ ${p.score}</span>${adFresh(p) ? `<span class="tag coral">📣 ${esc(tr('ad_badge'))}</span>` : ''}${p.assigned === 'me' ? `<span class="tag blue">${esc(tr('tag_mine'))}</span>` : ''}${p.approx ? `<span class="approx">${esc(tr('approx'))}</span>` : ''}</div></div>
      <button class="x" type="button" data-mc="close" aria-label="${esc(tr('close'))}">${ic('close', 16)}</button></div>
      <div class="btns"><button class="btn line" type="button" data-mc="open">${esc(tr('open'))}</button>${p.phone ? `<a class="btn coral" href="tel:${esc(p.phone)}" data-mc="call">${ic('phone', 17)} ${esc(tr('call'))}</a>` : ''}<button class="btn light" type="button" data-mc="route">${ic('route', 17)} ${esc(tr('route'))}</button></div>`;
    el.hidden = false;
  }
  function onMapCardClick(e) {
    const b = e.target.closest('[data-mc]'); if (!b) return;
    const el = $('mapCard'), id = Number(el.dataset.id), p = MAP.pts.find((x) => x.id === id);
    if (b.dataset.mc === 'close') el.hidden = true;
    else if (b.dataset.mc === 'open') openBusiness(id);
    else if (b.dataset.mc === 'call' && p) onCall(p, e);
    else if (b.dataset.mc === 'route' && p) goRoute(p, p.approx);
  }

  // ===================================================================
  // Uchrashuvlar
  // ===================================================================
  function renderMeet() {
    const el = $('v-meet');
    if (!el.dataset.built) {
      el.dataset.built = '1';
      el.innerHTML = `<div class="bhead"><h1 class="h1">${esc(tr('meet_title'))}</h1><button class="btn coral sm" type="button" id="mAdd">${ic('plus', 18)} ${esc(tr('meet_add'))}</button></div>
        <div class="seg" id="mSeg"></div>
        <div id="mMgr"></div>
        <div id="mList" class="vstack" style="margin-top:10px"></div>`;
      $('mAdd').addEventListener('click', () => openMeetingForm({ after: () => loadMeet() }));
      $('mSeg').addEventListener('click', (e) => { const b = e.target.closest('[data-r]'); if (!b || b.dataset.r === S.meet.range) return; S.meet.range = b.dataset.r; haptic('select'); drawMeetSeg(); loadMeet(); });
      $('mList').addEventListener('click', onMeetListClick);
    }
    drawMeetSeg();
    if (isOwner()) drawMgrSelect('mMgr', S.meet.manager, (v) => { S.meet.manager = v; loadMeet(); });
    loadMeet();
  }
  function drawMeetSeg() {
    const c = (S.meet.data && S.meet.data.counts) || {};
    const segs = [['today', 'seg_today', c.today], ['upcoming', 'seg_upcoming', c.upcoming], ['past', 'seg_past', c.needs_result]];
    $('mSeg').innerHTML = segs.map((s) => `<button type="button" data-r="${s[0]}" class="${S.meet.range === s[0] ? 'on' : ''}">${esc(tr(s[1]))}${s[2] ? `<i class="${s[0] === 'past' ? 'hot' : ''}">${s[2]}</i>` : ''}</button>`).join('');
  }
  async function drawMgrSelect(holder, value, onChange) {
    const h = $(holder);
    if (!h) return;
    const list = (await ensureManagers()).filter((m) => m.status !== 'kutilmoqda');
    h.innerHTML = `<label class="f" style="margin-top:8px"><select class="in" aria-label="${esc(tr('m_manager'))}"><option value="">👥 ${esc(tr('all'))}</option>${list.map((m) => `<option value="${m.tg_id}" ${value === m.tg_id ? 'selected' : ''}>${esc(dispName(m))}</option>`).join('')}</select></label>`;
    h.querySelector('select').addEventListener('change', (e) => onChange(e.target.value ? Number(e.target.value) : null));
  }
  async function loadMeet() {
    const st = S.meet, seq = ++st.seq, list = $('mList');
    if (!list) return;
    if (!st.data || st.data.range !== st.range) list.innerHTML = skel(2);
    try {
      const body = { range: st.range };
      if (isOwner() && st.manager) body.manager_id = st.manager;
      const r = await api('meetings', body);
      if (seq !== st.seq) return;
      st.data = Object.assign(r, { range: st.range });
      if (S.counts) { S.counts.needs_result = isOwner() && st.manager ? S.counts.needs_result : r.counts.needs_result; renderTabs(); }
      drawMeetSeg();
      drawMeetList();
    } catch (e) {
      if (seq !== st.seq) return;
      list.innerHTML = errBox('mRetry');
      $('mRetry').onclick = () => loadMeet();
    }
  }
  function drawMeetList() {
    const st = S.meet, list = $('mList'), rows = st.data.meetings;
    if (!rows.length) {
      const k = st.range === 'today' ? ['meet_empty_today', 'meet_empty_today_s'] : st.range === 'upcoming' ? ['meet_empty_up', ''] : ['meet_empty_past', ''];
      list.innerHTML = emptyBox(tr(k[0]), k[1] ? tr(k[1]) : '', `<button class="btn coral sm" type="button" data-madd="1">${ic('plus', 18)} ${esc(tr('m_new'))}</button>`);
      return;
    }
    let html = '', lastDay = '';
    rows.forEach((m) => {
      const day = dkey(Date.parse(m.starts_at));
      if (st.range !== 'today' && day !== lastDay) { html += `<div class="daylbl">${esc(dayLabel(Date.parse(m.starts_at)))}</div>`; lastDay = day; }
      html += meetCard(m);
    });
    list.innerHTML = html;
  }
  function meetCard(m) {
    const b = m.business || {};
    const where = uzq(m.place || b.address || b.landmark || '');
    // the tag only when it says something: "write the result", or a closed meeting's outcome ('Rejada' is the default)
    const tag = m.needs_result ? `<span class="tag coral">${esc(tr('needs_result'))}</span>` : m.status !== 'rejada' ? mstTag(m.status) : '';
    // an ended meeting needs only one thing: its result (full width)
    const acts = m.needs_result ? `<button class="btn sm coral" type="button" data-mres="${m.id}">${esc(tr('m_result'))}</button>`
      : `${b.phone ? `<a class="btn sm light" href="tel:${esc(b.phone)}" data-mcall="${m.id}">${ic('phone', 16)} ${esc(tr('call'))}</a>` : ''}${b.lat != null ? `<button class="btn sm light" type="button" data-mroute="${m.id}">${ic('route', 16)} ${esc(tr('route'))}</button>` : ''}<button class="btn sm" type="button" data-mres="${m.id}">${esc(tr('m_result'))}</button>`;
    return `<div class="mc ${m.needs_result ? 'need' : ''}" data-m="${m.id}">
      <div class="mc-top"><div class="time"><b>${esc(fmtHM(m.starts_at))}</b><small>${esc(tr('minutes', { n: m.duration_min }))}</small></div>
        <div class="t"><b>${catEmoji(b.category)} ${esc(uzq(b.name || ''))}</b>${where ? `<small>📍 ${esc(where)}</small>` : ''}${m.purpose ? `<small>🎯 ${esc(m.purpose)}</small>` : ''}${isOwner() ? `<small>👤 ${esc(m.manager_name || '')}</small>` : ''}</div>
        ${tag ? `<div>${tag}</div>` : ''}</div>
      ${m.status === 'rejada' ? `<div class="mc-act">${acts}</div>` : m.result_note ? `<p class="muted" style="margin:0">${esc(m.result_note)}</p>` : ''}
    </div>`;
  }
  function onMeetListClick(e) {
    if (e.target.closest('[data-madd]')) { openMeetingForm({ after: () => loadMeet() }); return; }
    const rows = (S.meet.data && S.meet.data.meetings) || [];
    const get = (a) => rows.find((m) => m.id === Number(a));
    const c = e.target.closest('[data-mcall]');
    if (c) { const m = get(c.dataset.mcall); if (m) onCall(Object.assign({}, m.business), e); return; }
    const r = e.target.closest('[data-mroute]');
    if (r) { const m = get(r.dataset.mroute); if (m) goRoute(m.business); return; }
    const res = e.target.closest('[data-mres]');
    if (res) { const m = get(res.dataset.mres); if (m) openResult(m, () => { loadMeet(); refreshMe(); }); return; }
    const card = e.target.closest('[data-m]');
    if (card) openMeeting(Number(card.dataset.m), get(card.dataset.m), () => loadMeet());
  }
  async function openMeeting(id, preset, after) {
    const sh = sheet(tr('meet_title'), '<div class="spin" style="margin:20px auto"></div>');
    let m = preset;
    if (!m) { try { m = (await api('meeting', { id })).meeting; } catch (e) { toast(errText(e)); closeSheet(sh); return; } }
    if (!S.sheets.includes(sh)) return;
    const done = () => { if (after) after(); if (S.tab === 'meet') loadMeet(); refreshMe(); };
    const draw = () => {
      const b = m.business || {};
      sh.setTitle(uzq(b.name) || tr('meet_title'));
      const end = Date.parse(m.ends_at);
      // only the meeting's own state here (the business status next to it read like a second, conflicting status)
      sh.body.innerHTML = `<div class="tags">${m.needs_result ? `<span class="tag coral">${esc(tr('needs_result'))}</span>` : ''}${mstTag(m.status)}</div>
        <div class="box"><div class="kv">
          <div><span>${esc(tr('m_at'))}</span><b>${esc(fmtWhen(m.starts_at))}–${esc(fmtHM(end))} (${esc(tr('minutes', { n: m.duration_min }))})</b></div>
          ${m.place ? `<div><span>${esc(tr('m_place'))}</span><b>${esc(m.place)}</b></div>` : ''}
          ${m.purpose ? `<div><span>${esc(tr('m_purpose'))}</span><b style="white-space:pre-wrap">${esc(m.purpose)}</b></div>` : ''}
          ${b.address || b.landmark ? `<div><span>${esc(tr('b_address'))}</span><b>${esc(uzq([b.address, b.landmark].filter(Boolean).join(' · ')))}</b></div>` : ''}
          ${b.phone ? `<div><span>${esc(tr('b_phone'))}</span><b>${esc(fmtPhone(b.phone))}</b></div>` : ''}
          ${isOwner() ? `<div><span>${esc(tr('m_manager'))}</span><b>${esc(m.manager_name || '')}</b></div>` : ''}
          ${m.result_note ? `<div><span>${esc(tr('m_result_note'))}</span><b style="white-space:pre-wrap">${esc(m.result_note)}</b></div>` : ''}
          ${m.next_meeting_id ? `<div><span>${esc(tr('m_next'))}</span><b><a href="#" id="mNext">${esc(tr('open'))}</a></b></div>` : ''}
        </div></div>
        <div class="btns">${b.phone ? `<a class="btn light" href="tel:${esc(b.phone)}" id="mCall">${ic('phone', 18)} ${esc(tr('call'))}</a>` : ''}${b.lat != null ? `<button class="btn light" type="button" id="mRoute">${ic('route', 18)} ${esc(tr('route'))}</button>` : ''}</div>
        ${m.status === 'rejada' ? `<div class="btns"><button class="btn line" type="button" id="mEdit">${ic('edit', 18)} ${esc(tr('edit'))}</button><button class="btn coral" type="button" id="mRes">${esc(tr('m_result'))}</button></div>` : ''}
        <button class="btn light" type="button" id="mBiz">${esc(tr('m_open_biz'))}</button>`;
      const q = (s) => sh.body.querySelector(s);
      if (q('#mCall')) q('#mCall').addEventListener('click', (e) => onCall(Object.assign({}, b), e));
      if (q('#mRoute')) q('#mRoute').addEventListener('click', () => goRoute(b));
      if (q('#mEdit')) q('#mEdit').addEventListener('click', () => openMeetingForm({ meeting: m, after: (r) => { m = r.meeting; draw(); done(); } }));
      if (q('#mRes')) q('#mRes').addEventListener('click', () => openResult(m, (r) => { m = r.meeting; draw(); done(); }));
      if (q('#mNext')) q('#mNext').addEventListener('click', (e) => { e.preventDefault(); openMeeting(m.next_meeting_id, null, after); });
      q('#mBiz').addEventListener('click', () => openBusiness(m.business_id));
    };
    draw();
  }
  function whenPresets() {
    const n = now();
    const p = [];
    if (atDay(0, 15) > n + 30 * MIN) p.push(['p_today15', atDay(0, 15)]);
    p.push(['p_tom10', atDay(1, 10)], ['p_tom15', atDay(1, 15)], ['p_after10', atDay(2, 10)]);
    return p;
  }
  async function pickBusiness() {
    return new Promise((resolve) => {
      let done = false, seq = 0;
      const sh = sheet(tr('pick_title'), `<label class="sbox">${ic('search', 18)}<input type="search" id="pkQ" autocomplete="off" placeholder="${esc(tr('pick_ph'))}"></label><div id="pkList" class="list"></div>`, { onClose: () => { if (!done) { done = true; resolve(null); } } });
      const listEl = sh.body.querySelector('#pkList');
      let rows = [];
      const load = async (qv) => {
        const s = ++seq;
        listEl.innerHTML = '<div class="spin" style="margin:16px auto"></div>';
        const body = qv ? { q: qv, limit: 30, sort: 'priority' } : { mine: !isOwner(), limit: 30, sort: 'recent_activity' };
        try {
          let r = await api('businesses', body);
          if (!qv && !r.items.length) r = await api('businesses', { limit: 30, sort: 'priority' });
          if (s !== seq) return;
          rows = r.items;
          listEl.innerHTML = rows.length ? rows.map((b) => `<button class="it" type="button" data-p="${b.id}"><span class="emo" style="width:38px;height:38px;font-size:20px">${catEmoji(b.category)}</span><div class="t"><b>${esc(uzq(b.name))}</b><small>${esc(uzq([b.landmark || b.address, b.district ? distLabel(b.district) : ''].filter(Boolean).join(' · ')))}</small></div>${statusTag(b.status)}</button>`).join('') : `<p class="hint" style="text-align:center;padding:16px">${esc(tr('pick_empty'))}</p>`;
        } catch (e) { if (s === seq) listEl.innerHTML = `<p class="hint">${esc(errText(e))}</p>`; }
      };
      let qt = 0;
      sh.body.querySelector('#pkQ').addEventListener('input', (e) => { clearTimeout(qt); const v = e.target.value.trim(); qt = setTimeout(() => load(v), 320); });
      listEl.addEventListener('click', (e) => { const x = e.target.closest('[data-p]'); if (!x) return; done = true; resolve(rows.find((b) => b.id === Number(x.dataset.p)) || null); closeSheet(sh); });
      load('');
    });
  }
  async function openMeetingForm(o) {
    const m = o.meeting, edit = !!m, owner = isOwner();
    if (owner) await ensureManagers();
    let biz = edit ? m.business : o.business || null;
    const v = {
      when: edit ? toInput(Date.parse(m.starts_at)) : '', dur: edit ? m.duration_min : 30, place: edit ? m.place || '' : '', purpose: edit ? m.purpose || '' : '',
      manager: edit ? m.manager_id : biz && biz.assigned_to ? biz.assigned_to : S.me.tg_id,
    };
    // the chosen time in words under the native picker (its placeholder follows the browser locale, not the app's)
    const echo = () => { const st = fromInput(v.when); return st ? tr('m_when_echo', { when: fmtWhen(st) }) : ''; };
    const sh = sheet(edit ? tr('m_edit') : tr('m_new'), '');
    const draw = () => {
      sh.body.innerHTML = `
        <div class="f" style="display:flex;flex-direction:column;gap:5px;font-size:12.5px;color:var(--muted);font-weight:500">${esc(tr('m_business'))}
          ${biz ? `<div class="picked"><span class="emo">${catEmoji(biz.category)}</span><div class="grow"><b style="color:var(--ink);font-size:15px">${esc(uzq(biz.name))}</b></div>${edit || o.business ? '' : `<button class="btn light sm" type="button" id="fPick">${esc(tr('m_change'))}</button>`}</div>`
            : `<button class="btn line" type="button" id="fPick">${ic('search', 18)} ${esc(tr('m_pick'))}</button>`}</div>
        <label class="f">${esc(tr('m_when'))}<input class="in" type="datetime-local" id="fWhen" value="${esc(v.when)}"></label>
        <p class="hint" id="fWhenTxt" style="margin-top:-6px">${esc(echo())}</p>
        <div class="presets" id="fPre">${whenPresets().map((p) => `<button type="button" data-ms="${p[1]}">${esc(tr(p[0]))}</button>`).join('')}</div>
        <div class="sec">${esc(tr('m_duration'))}</div>
        <div class="seg" id="fDur">${[15, 30, 45, 60, 90].map((n) => `<button type="button" data-d="${n}" class="${v.dur === n ? 'on' : ''}">${esc(tr('minutes', { n }))}</button>`).join('')}</div>
        <label class="f">${esc(tr('m_place'))}<input class="in" id="fPlace" maxlength="200" value="${esc(v.place)}" placeholder="${esc(tr('m_place_ph'))}"></label>
        <label class="f">${esc(tr('m_purpose'))}<textarea class="in" id="fPurp" maxlength="300" placeholder="${esc(tr('m_purpose_ph'))}">${esc(v.purpose)}</textarea></label>
        ${owner ? `<label class="f">${esc(tr('m_manager'))}<select class="in" id="fMgr">${(S.mgrs || []).filter((x) => x.status === 'faol').map((x) => `<option value="${x.tg_id}" ${v.manager === x.tg_id ? 'selected' : ''}>${esc(dispName(x))}${x.tg_id === S.me.tg_id ? ` (${esc(tr('you'))})` : ''}</option>`).join('')}</select></label>
          ${edit ? `<p class="hint" style="margin-top:-6px">${esc(tr('m_move_hint'))}</p>` : ''}` : ''}
        <div class="sticky"><button class="btn coral" type="button" id="fSave">${esc(tr('save'))}</button></div>`;
      const q = (s) => sh.body.querySelector(s);
      const setWhen = (val) => { v.when = val; q('#fWhenTxt').textContent = echo(); };
      if (q('#fPick')) q('#fPick').addEventListener('click', async () => { const b = await pickBusiness(); if (b) { biz = b; if (owner) v.manager = b.assigned_to || S.me.tg_id; draw(); } });
      q('#fWhen').addEventListener('input', (e) => { setWhen(e.target.value); e.target.classList.remove('err'); });
      q('#fPre').addEventListener('click', (e) => { const x = e.target.closest('[data-ms]'); if (!x) return; setWhen(toInput(Number(x.dataset.ms))); q('#fWhen').value = v.when; haptic('select'); });
      q('#fDur').addEventListener('click', (e) => { const x = e.target.closest('[data-d]'); if (!x) return; v.dur = Number(x.dataset.d); sh.body.querySelectorAll('#fDur button').forEach((y) => y.classList.toggle('on', y === x)); });
      q('#fPlace').addEventListener('input', (e) => { v.place = e.target.value; });
      q('#fPurp').addEventListener('input', (e) => { v.purpose = e.target.value; });
      if (q('#fMgr')) q('#fMgr').addEventListener('change', (e) => { v.manager = Number(e.target.value); });
      q('#fSave').addEventListener('click', async (e) => {
        if (!biz) { haptic('error'); toast(tr('m_need_biz')); return; }
        const st = fromInput(v.when);
        if (!st) { haptic('error'); toast(tr('m_need_when')); q('#fWhen').classList.add('err'); return; }
        const fields = { starts_at: st, duration_min: v.dur, place: v.place.trim() || null, purpose: v.purpose.trim() || null };
        let body;
        if (edit) { // only what changed (API §7.16): an old meeting can still get a new place or purpose
          body = { id: m.id };
          if (Date.parse(st) !== Date.parse(m.starts_at)) body.starts_at = st;
          if (fields.duration_min !== m.duration_min) body.duration_min = fields.duration_min;
          if (fields.place !== (m.place || null)) body.place = fields.place;
          if (fields.purpose !== (m.purpose || null)) body.purpose = fields.purpose;
          if (owner && v.manager && v.manager !== m.manager_id) body.manager_id = v.manager;
          if (Object.keys(body).length === 1) { closeSheet(sh); return; }
        } else body = Object.assign({ business_id: biz.id }, fields, owner && v.manager ? { manager_id: v.manager } : {});
        if (body.starts_at) { // the time window is checked only for a time that is being set
          const ms = Date.parse(st);
          if (ms < now() - DAY || ms > now() + 366 * DAY) { haptic('error'); toast(tr('m_when_bad')); q('#fWhen').classList.add('err'); return; }
        }
        // moving to another manager needs the business re-assigned first: say how, instead of the bare "taken"
        const r = await busy(e.currentTarget, () => api('meeting_save', body), (err) => (edit && err.code === 'taken' && body.manager_id ? (toast(tr('m_move_hint'), null, 6000), true) : false));
        if (!r) return;
        haptic('success'); closeSheet(sh); toast(tr('m_saved'));
        if (o.after) o.after(r);
        if (S.tab === 'meet' && !o.after) loadMeet();
        refreshMe();
      });
    };
    draw();
  }
  function openResult(m, after) {
    const st = { result: '', next: false, when: '', note: '' };
    const sh = sheet(tr('r_title'), '');
    const draw = () => {
      const needNext = st.result === 'kochirildi';
      sh.body.innerHTML = `<p class="muted" style="margin:0">${esc(uzq((m.business || {}).name || ''))} · ${esc(fmtWhen(m.starts_at))}</p>
        <div class="results" style="grid-template-columns:1fr 1fr 1fr" id="rRes">${['otkazildi', 'kochirildi', 'bekor'].map((k) => `<button type="button" data-r="${k}" class="${k === 'otkazildi' ? 'good' : k === 'bekor' ? 'bad' : ''} ${st.result === k ? 'on' : ''}">${esc(lbl('mstatus', k))}</button>`).join('')}</div>
        ${st.result && !needNext ? `<label class="toggle"><span>${esc(tr('r_next_opt'))}</span><input type="checkbox" id="rNextT" ${st.next ? 'checked' : ''}></label>` : ''}
        ${needNext || st.next ? `<label class="f">${esc(tr(needNext ? 'r_next' : 'r_next_when'))}<input class="in" type="datetime-local" id="rWhen" value="${esc(st.when)}"></label><p class="hint" id="rWhenTxt" style="margin-top:-6px">${esc(fromInput(st.when) ? tr('m_when_echo', { when: fmtWhen(fromInput(st.when)) }) : '')}</p><div class="presets" id="rPre">${whenPresets().map((p) => `<button type="button" data-ms="${p[1]}">${esc(tr(p[0]))}</button>`).join('')}</div>` : ''}
        <textarea class="in" id="rNote" maxlength="1000" placeholder="${esc(tr('r_note_ph'))}">${esc(st.note)}</textarea>
        <button class="btn coral" type="button" id="rSave">${esc(tr('save'))}</button>`;
      const q = (s) => sh.body.querySelector(s);
      const setWhen = (val) => { st.when = val; const t = q('#rWhenTxt'), w = fromInput(val); if (t) t.textContent = w ? tr('m_when_echo', { when: fmtWhen(w) }) : ''; };
      q('#rRes').addEventListener('click', (e) => { const x = e.target.closest('[data-r]'); if (!x) return; st.result = x.dataset.r; haptic('select'); draw(); });
      if (q('#rNextT')) q('#rNextT').addEventListener('change', (e) => { st.next = e.target.checked; draw(); });
      if (q('#rWhen')) q('#rWhen').addEventListener('input', (e) => { setWhen(e.target.value); });
      if (q('#rPre')) q('#rPre').addEventListener('click', (e) => { const x = e.target.closest('[data-ms]'); if (!x) return; setWhen(toInput(Number(x.dataset.ms))); q('#rWhen').value = st.when; haptic('select'); });
      q('#rNote').addEventListener('input', (e) => { st.note = e.target.value; });
      q('#rSave').addEventListener('click', async (e) => {
        if (!st.result) { haptic('error'); toast(tr('r_need')); return; }
        const body = { id: m.id, result: st.result, note: st.note.trim() || null };
        if (st.result === 'kochirildi' || st.next) {
          const w = fromInput(st.when);
          if (!w || Date.parse(w) <= now()) { haptic('error'); toast(tr('r_need_next')); const x = q('#rWhen'); if (x) x.classList.add('err'); return; }
          body.next = { starts_at: w };
        }
        const r = await busy(e.currentTarget, () => api('meeting_result', body));
        if (!r) return;
        haptic('success'); closeSheet(sh);
        toast(r.next ? tr('r_next_made', { when: fmtWhen(r.next.starts_at) }) : tr('r_saved'));
        if (after) after(r);
      });
    };
    draw();
  }

  // ===================================================================
  // Bitimlar
  // ===================================================================
  function renderDeals() {
    const el = $('v-deals');
    if (!el.dataset.built) {
      el.dataset.built = '1';
      el.innerHTML = `<div class="bhead"><h1 class="h1">${esc(tr('deals_title'))}</h1><button class="btn coral sm" type="button" id="dAdd">${ic('plus', 18)} ${esc(tr('deal_add'))}</button></div>
        <div id="dTot"></div><div id="dMgr"></div>
        <div class="stagebar" id="dSeg" style="margin-top:10px"></div>
        <div id="dList" class="vstack" style="margin-top:10px"></div>`;
      $('dAdd').addEventListener('click', () => openDealForm({ after: () => loadDeals() }));
      $('dSeg').addEventListener('click', (e) => { const b = e.target.closest('[data-st]'); if (!b) return; S.deals.stage = b.dataset.st; haptic('select'); drawDealSeg(); drawDealList(); });
      $('dList').addEventListener('click', (e) => {
        if (e.target.closest('[data-dadd]')) { openDealForm({ after: () => loadDeals() }); return; }
        const c = e.target.closest('[data-d]');
        if (c) { const d = S.deals.data.deals.find((x) => x.id === Number(c.dataset.d)); openDeal(d.id, d, () => loadDeals()); }
      });
    }
    if (isOwner()) drawMgrSelect('dMgr', S.deals.manager, (v) => { S.deals.manager = v; loadDeals(); });
    loadDeals();
  }
  async function loadDeals() {
    const st = S.deals, seq = ++st.seq;
    if (!$('dList')) return;
    if (!st.data) { $('dList').innerHTML = skel(2); $('dTot').innerHTML = '<div class="sk" style="height:110px;border-radius:18px"></div>'; }
    try {
      const body = { limit: 500 };
      if (isOwner() && st.manager) body.manager_id = st.manager;
      const r = await api('deals', body);
      if (seq !== st.seq) return;
      st.data = r;
      drawDealTotals(); drawDealSeg(); drawDealList();
    } catch (e) {
      if (seq !== st.seq) return;
      $('dList').innerHTML = errBox('dRetry'); $('dTot').innerHTML = '';
      $('dRetry').onclick = () => loadDeals();
    }
  }
  function drawDealTotals() {
    const t = S.deals.data.totals;
    $('dTot').innerHTML = `<div class="hero"><small>${esc(tr('tot_open'))}${isOwner() && !S.deals.manager ? ' · ' + esc(tr('tot_team')) : ''}</small><strong>${esc(money(t.open_amount))}</strong><small>${esc(tr('deals_n', { n: t.open_count }))}</small>
      <div class="hrow"><div><small>${esc(tr('tot_expected'))}</small><b>${esc(money(t.expected_commission))}</b></div><div><small>${esc(tr('tot_paid'))}</small><b>${esc(money(t.paid_amount))}</b></div></div>
      <div class="hrow"><div><small>${esc(tr('tot_earned'))}</small><b style="color:#7BE0A1">${esc(money(t.commission_earned))}</b></div></div></div>`;
  }
  function drawDealSeg() {
    const t = S.deals.data ? S.deals.data.totals.by_stage : null;
    const all = t ? STAGES.reduce((s, k) => s + t[k].count, 0) : 0;
    $('dSeg').innerHTML = `<button type="button" class="chip ${!S.deals.stage ? 'on' : ''}" data-st="">${esc(tr('all'))}${t ? ` <span class="n">${all}</span>` : ''}</button>` +
      STAGES.map((s) => `<button type="button" class="chip ${S.deals.stage === s ? 'on' : ''}" data-st="${s}">${esc(lbl('stage', s))}${t ? ` <span class="n">${t[s].count}</span>` : ''}</button>`).join('');
  }
  function drawDealList() {
    const st = S.deals;
    const rows = st.data.deals.filter((d) => !st.stage || d.stage === st.stage);
    if (!rows.length) {
      $('dList').innerHTML = st.data.deals.length ? emptyBox(tr('d_empty_stage'), '') : emptyBox(tr('d_empty'), tr('d_empty_s'), `<button class="btn coral sm" type="button" data-dadd="1">${ic('plus', 18)} ${esc(tr('d_new'))}</button>`);
      return;
    }
    $('dList').innerHTML = rows.map(dealCard).join('');
  }
  function dealCard(d) {
    const b = d.business || {};
    const mineD = d.manager_id === S.me.tg_id;
    const comm = d.stage === 'tolandi' ? `<span class="comm">✓ ${esc(tr('d_earned', { sum: money(d.commission_earned) }))}</span>`
      : d.stage === 'yoqotildi' ? (d.lost_reason ? `<span>${esc(tr('d_lost_reason'))}: ${esc(d.lost_reason)}</span>` : '')
        : d.amount ? `<span class="comm">${esc(tr(mineD ? 'd_commission_my' : 'd_commission', { pct: pctTxt(d.commission_pct), sum: money(d.commission_expected) }))}</span>` : '';
    return `<div class="dc" data-d="${d.id}">
      <div class="top"><span class="emo" style="width:40px;height:40px;font-size:21px">${catEmoji(b.category)}</span><div class="t"><b>${esc(uzq(b.name || ''))}</b><small>${esc(d.title)}${d.package ? ' · ' + esc(d.package) : ''}</small></div>${stageTag(d.stage)}</div>
      <div class="sum ${d.stage === 'tolandi' || d.amount ? '' : 'none'}">${d.stage === 'tolandi' ? esc(money(d.paid_amount)) : d.amount ? esc(money(d.amount)) : '—'}</div>
      <div class="meta">${comm}${d.expected_date && OPEN.includes(d.stage) ? `<span>⏳ ${esc(fmtDateKey(d.expected_date))}</span>` : ''}${d.stage === 'tolandi' && d.paid_at ? `<span>${esc(tr('d_paid_on', { date: fmtDM(Date.parse(d.paid_at)) }))}</span>` : ''}${isOwner() ? `<span>👤 ${esc(d.manager_name || '')}</span>` : ''}</div>
    </div>`;
  }
  async function openDeal(id, preset, after) {
    let d = preset;
    if (!d) { // one deal by id (API §7.18a), however many deals there are
      try { d = (await api('deal', { id })).deal; } catch (e) { toast(errText(e)); return; }
    }
    // titled by the business (most deals share the default title); the deal title goes into the hero
    const titleOf = (x) => uzq((x.business || {}).name) || x.title;
    const sh = sheet(titleOf(d), '');
    const done = (r) => { if (r && r.deal) d = r.deal; draw(); if (after) after(); if (S.tab === 'deals') loadDeals(); refreshMe(); };
    const draw = () => {
      const b = d.business || {};
      const owner = isOwner();
      sh.setTitle(titleOf(d));
      sh.body.innerHTML = `<div class="tags">${stageTag(d.stage)}</div>
        <div class="hero"><small>${esc(d.title)}${d.package ? ' · ' + esc(d.package) : ''}</small><strong>${d.stage === 'tolandi' ? esc(money(d.paid_amount)) : d.amount ? esc(money(d.amount)) : esc(tr('d_amount_none'))}</strong>
          <small>${d.stage === 'tolandi' ? esc(tr('d_earned', { sum: money(d.commission_earned) })) : esc(tr(d.manager_id === S.me.tg_id ? 'd_commission_my' : 'd_commission', { pct: pctTxt(d.commission_pct), sum: d.amount ? money(d.commission_expected) : '—' }))}</small></div>
        <div class="box"><div class="kv">
          ${d.package ? `<div><span>${esc(tr('d_package'))}</span><b>${esc(d.package)}</b></div>` : ''}
          ${d.expected_date ? `<div><span>${esc(tr('d_expected'))}</span><b>${esc(fmtDateKey(d.expected_date))}</b></div>` : ''}
          ${d.paid_at ? `<div><span>${esc(tr('d_paid_at'))}</span><b>${esc(fmtShort(d.paid_at))}</b></div>` : ''}
          ${d.note ? `<div><span>${esc(tr('d_note'))}</span><b style="white-space:pre-wrap">${esc(d.note)}</b></div>` : ''}
          ${d.lost_reason ? `<div><span>${esc(tr('d_lost_reason'))}</span><b>${esc(d.lost_reason)}</b></div>` : ''}
          ${owner ? `<div><span>${esc(tr('d_manager'))}</span><b>${esc(d.manager_name || '')}</b></div>` : ''}
          <div><span>${esc(tr('d_created'))}</span><b>${esc(fmtShort(d.created_at))}</b></div>
        </div></div>
        ${OPEN.includes(d.stage) ? `<div class="btns"><button class="btn line" type="button" id="dEdit">${ic('edit', 18)} ${esc(tr('edit'))}</button><button class="btn danger" type="button" id="dLost">${esc(tr('d_lost'))}</button></div>` : ''}
        ${d.stage === 'yoqotildi' ? `<button class="btn line" type="button" id="dReopen">${esc(tr('d_reopen'))}</button>` : ''}
        ${owner ? `<button class="btn coral" type="button" id="dPay">${ic('check', 18)} ${esc(d.stage === 'tolandi' ? tr('d_pay_again') : tr('d_pay'))}</button>` : d.stage !== 'tolandi' && d.stage !== 'yoqotildi' ? `<p class="hint" style="text-align:center">${esc(tr('d_owner_pays'))}</p>` : ''}
        <button class="btn light" type="button" id="dBiz">${esc(tr('m_open_biz'))}</button>`;
      const q = (s) => sh.body.querySelector(s);
      if (q('#dEdit')) q('#dEdit').addEventListener('click', () => openDealForm({ deal: d, after: done }));
      if (q('#dLost')) q('#dLost').addEventListener('click', () => openLost(d, done));
      if (q('#dReopen')) q('#dReopen').addEventListener('click', async (e) => { const r = await busy(e.currentTarget, () => api('deal_save', { id: d.id, stage: 'taklif' })); if (r) { haptic('success'); toast(tr('d_reopened')); done(r); } });
      if (q('#dPay')) q('#dPay').addEventListener('click', () => openPaid(d, done));
      q('#dBiz').addEventListener('click', () => openBusiness(d.business_id));
    };
    draw();
  }
  async function openDealForm(o) {
    const d = o.deal, edit = !!d, owner = isOwner();
    if (owner) await ensureManagers();
    let biz = edit ? d.business : o.business || null;
    const v = {
      title: edit ? d.title : '', pkg: edit ? d.package || '' : '', amount: edit && d.amount ? String(d.amount) : '', stage: edit ? d.stage : 'yangi',
      expected: edit ? d.expected_date || '' : '', note: edit ? d.note || '' : '', manager: edit ? d.manager_id : biz && biz.assigned_to ? biz.assigned_to : S.me.tg_id,
    };
    const pkgs = (S.settings && S.settings.packages) || [];
    const sh = sheet(edit ? tr('d_edit') : tr('d_new'), '');
    const pctFor = () => {
      if (edit && (!owner || v.manager === d.manager_id)) return d.commission_pct;
      if (owner) { const m = (S.mgrs || []).find((x) => x.tg_id === v.manager); return m ? m.commission_pct : S.me.commission_pct; }
      return S.me.commission_pct;
    };
    const calc = () => {
      const n = Number(String(v.amount).replace(/\D/g, '')) || 0;
      const el = sh.body.querySelector('#gCalc');
      if (el) el.textContent = n ? `${money(n)} · ${tr(owner && v.manager !== S.me.tg_id ? 'd_commission' : 'd_commission_my', { pct: pctTxt(pctFor()), sum: money(commission(n, pctFor())) })}` : tr('d_amount_none');
    };
    const draw = () => {
      sh.body.innerHTML = `
        <div class="f" style="display:flex;flex-direction:column;gap:5px;font-size:12.5px;color:var(--muted);font-weight:500">${esc(tr('m_business'))}
          ${biz ? `<div class="picked"><span class="emo">${catEmoji(biz.category)}</span><div class="grow"><b style="color:var(--ink);font-size:15px">${esc(uzq(biz.name))}</b></div>${edit || o.business ? '' : `<button class="btn light sm" type="button" id="gPick">${esc(tr('m_change'))}</button>`}</div>`
            : `<button class="btn line" type="button" id="gPick">${ic('search', 18)} ${esc(tr('m_pick'))}</button>`}</div>
        <label class="f">${esc(tr('d_title'))}<input class="in" id="gTitle" maxlength="120" value="${esc(v.title)}" placeholder="${esc(tr('d_title_default'))}"></label>
        <label class="f">${esc(tr('d_amount'))}<input class="in" id="gAmt" inputmode="numeric" maxlength="16" autocomplete="off" value="${esc(v.amount ? grp(v.amount) : '')}" placeholder="${esc(tr('d_amount_ph'))}"></label>
        <p class="calc" id="gCalc"></p>
        <div class="sec">${esc(tr('d_stage'))}</div>
        <div class="seg" id="gStage">${OPEN.map((s) => `<button type="button" data-s="${s}" class="${v.stage === s ? 'on' : ''}">${esc(lbl('stage', s))}</button>`).join('')}</div>
        ${pkgs.length ? `<div class="sec">${esc(tr('d_package'))}</div><div class="opts" id="gPkgs">${pkgs.map((p) => `<button type="button" data-p="${esc(p.name)}" data-price="${p.price == null ? '' : p.price}" class="${v.pkg === p.name ? 'on' : ''}">${esc(p.name)}${p.price != null ? ` <small>${esc(money(p.price))}</small>` : ''}</button>`).join('')}</div>` : ''}
        <label class="f">${esc(tr('d_package'))}<input class="in" id="gPkg" maxlength="80" value="${esc(v.pkg)}" placeholder="${esc(tr('d_package_ph'))}"></label>
        <label class="f">${esc(tr('d_expected'))}<input class="in" type="date" id="gExp" min="${todayKey()}" value="${esc(v.expected)}"></label>
        <label class="f">${esc(tr('d_note'))}<textarea class="in" id="gNote" maxlength="1000">${esc(v.note)}</textarea></label>
        ${owner ? `<label class="f">${esc(tr('d_manager'))}<select class="in" id="gMgr">${(S.mgrs || []).filter((x) => x.status === 'faol').map((x) => `<option value="${x.tg_id}" ${v.manager === x.tg_id ? 'selected' : ''}>${esc(dispName(x))} · ${esc(pctTxt(x.commission_pct))}%</option>`).join('')}</select></label>
          ${edit ? `<p class="hint" style="margin-top:-6px">${esc(tr('m_move_hint'))}</p>` : ''}` : ''}
        <div class="sticky"><button class="btn coral" type="button" id="gSave">${esc(tr('save'))}</button></div>`;
      const q = (s) => sh.body.querySelector(s);
      if (q('#gPick')) q('#gPick').addEventListener('click', async () => { const b = await pickBusiness(); if (b) { biz = b; if (owner) v.manager = b.assigned_to || S.me.tg_id; draw(); } });
      q('#gTitle').addEventListener('input', (e) => { v.title = e.target.value; });
      q('#gAmt').addEventListener('input', (e) => {
        const digits = e.target.value.replace(/\D/g, '').slice(0, 11);
        v.amount = digits; e.target.value = digits ? grp(digits) : ''; calc();
      });
      q('#gStage').addEventListener('click', (e) => { const x = e.target.closest('[data-s]'); if (!x) return; v.stage = x.dataset.s; sh.body.querySelectorAll('#gStage button').forEach((y) => y.classList.toggle('on', y === x)); haptic('select'); });
      if (q('#gPkgs')) q('#gPkgs').addEventListener('click', (e) => {
        const x = e.target.closest('[data-p]'); if (!x) return;
        v.pkg = v.pkg === x.dataset.p ? '' : x.dataset.p;
        if (v.pkg && x.dataset.price && !v.amount) v.amount = x.dataset.price;
        const y = sh.ov.querySelector('.sheet').scrollTop; draw(); sh.ov.querySelector('.sheet').scrollTop = y;
      });
      q('#gPkg').addEventListener('input', (e) => { v.pkg = e.target.value; });
      q('#gExp').addEventListener('change', (e) => { v.expected = e.target.value; });
      q('#gNote').addEventListener('input', (e) => { v.note = e.target.value; });
      if (q('#gMgr')) q('#gMgr').addEventListener('change', (e) => { v.manager = Number(e.target.value); calc(); });
      q('#gSave').addEventListener('click', async (e) => {
        if (!biz) { haptic('error'); toast(tr('m_need_biz')); return; }
        const amount = Number(String(v.amount).replace(/\D/g, '')) || 0;
        if (amount > 1e10) { haptic('error'); toast(tr('d_amount_bad')); return; }
        const title = v.title.trim();
        const body = edit ? { id: d.id } : { business_id: biz.id };
        if (title.length >= 2) body.title = title; else if (edit) body.title = d.title;
        Object.assign(body, { package: v.pkg.trim() || null, amount, stage: v.stage, expected_date: v.expected || null, note: v.note.trim() || null });
        if (owner && v.manager && (!edit || v.manager !== d.manager_id)) body.manager_id = v.manager;
        const r = await busy(e.currentTarget, () => api('deal_save', body), (err) => (edit && err.code === 'taken' && body.manager_id ? (toast(tr('m_move_hint'), null, 6000), true) : false));
        if (!r) return;
        haptic('success'); closeSheet(sh); toast(tr('d_saved'));
        if (o.after) o.after(r);
        refreshMe();
      });
      calc();
    };
    draw();
  }
  function openLost(d, after) {
    const sh = sheet(tr('d_lost_title'), `<textarea class="in" id="lReason" maxlength="500" placeholder="${esc(tr('d_lost_ph'))}"></textarea><button class="btn danger" type="button" id="lSave">${esc(tr('d_lost'))}</button>`);
    sh.body.querySelector('#lSave').addEventListener('click', async (e) => {
      const r = await busy(e.currentTarget, () => api('deal_lost', { id: d.id, reason: sh.body.querySelector('#lReason').value.trim() || null }));
      if (!r) return;
      haptic('success'); closeSheet(sh); toast(tr('d_lost_ok')); after(r);
    });
  }
  function openPaid(d, after) {
    const v = { amount: String(d.stage === 'tolandi' ? d.paid_amount || '' : d.amount || ''), date: d.paid_at ? dkey(Date.parse(d.paid_at)) : todayKey(), note: '' };
    const sh = sheet(tr('d_pay'), `<p class="muted" style="margin:0">${esc(uzq((d.business || {}).name || ''))} · ${esc(d.title)}</p>
      <label class="f">${esc(tr('d_paid_amount'))}<input class="in" id="pAmt" inputmode="numeric" maxlength="16" value="${esc(v.amount ? grp(v.amount) : '')}"></label>
      <p class="calc" id="pCalc"></p>
      <label class="f">${esc(tr('d_paid_at'))}<input class="in" type="date" id="pDate" max="${todayKey()}" value="${esc(v.date)}"></label>
      <textarea class="in" id="pNote" maxlength="1000" placeholder="${esc(tr('d_note'))} (${esc(tr('optional'))})"></textarea>
      <button class="btn coral" type="button" id="pSave">${ic('check', 18)} ${esc(tr('d_pay'))}</button>`);
    const q = (s) => sh.body.querySelector(s);
    const calc = () => { const n = Number(v.amount) || 0; q('#pCalc').textContent = n ? tr('d_paid_info', { pct: pctTxt(d.commission_pct), sum: money(commission(n, d.commission_pct)) }) : ''; };
    q('#pAmt').addEventListener('input', (e) => { const digits = e.target.value.replace(/\D/g, '').slice(0, 11); v.amount = digits; e.target.value = digits ? grp(digits) : ''; calc(); });
    q('#pDate').addEventListener('change', (e) => { v.date = e.target.value; });
    calc();
    q('#pSave').addEventListener('click', async (e) => {
      const n = Number(v.amount) || 0;
      if (n < 1) { haptic('error'); toast(tr('d_need_paid')); q('#pAmt').classList.add('err'); return; }
      const body = { id: d.id, paid_amount: n, paid_at: v.date && v.date !== todayKey() ? v.date : null };
      const note = q('#pNote').value.trim();
      if (note) body.note = note;
      const r = await busy(e.currentTarget, () => api('deal_paid', body));
      if (!r) return;
      haptic('success'); closeSheet(sh); toast(tr('d_paid_ok')); after(r);
    });
  }

  // ===================================================================
  // Profil
  // ===================================================================
  function renderProf() {
    const el = $('v-prof'), me = S.me, owner = isOwner(), planner = isPlanner();
    const pending = (S.counts && S.counts.pending_managers) || 0;
    // «🧺 Savatlar» for planners: in the owner's tools, or a box of its own for an operator
    const bkRow = planner ? `<button class="mrow" type="button" id="pBasket"><span class="ii" style="font-size:20px" aria-hidden="true">🧺</span><span class="t"><b>${esc(tr('bk_list'))}</b><small>${esc(tr('bk_list_s'))}</small></span>${ic('chev', 18)}</button>` : '';
    el.innerHTML = `
      <div class="vstack">
        <div class="me"><div class="ava">${esc(initial(dispName(me)))}</div><div class="grow"><b>${esc(dispName(me))}</b>
          <div class="tags" style="margin-top:4px"><span class="tag ${owner ? 'ink' : 'coral'}">${esc(lbl('role', me.role))}</span>${me.username ? `<span class="tag">@${esc(me.username)}</span>` : ''}</div></div></div>
        ${owner ? '' : `<div class="box soft"><p style="color:var(--ink2)">💰 ${esc(tr('my_share', { pct: pctTxt(me.commission_pct) }))}</p></div>`}
        <div class="seg" id="pSeg">${['today', 'week', 'month'].map((p) => `<button type="button" data-p="${p}" class="${S.prof.period === p ? 'on' : ''}">${esc(tr('per_' + p))}</button>`).join('')}</div>
        <div id="pStats">${S.prof.stats ? '' : '<div class="tiles t3">' + '<div class="sk" style="height:62px;border-radius:16px"></div>'.repeat(6) + '</div>'}</div>
        ${owner ? `<div class="box"><h3>${esc(tr('owner_tools'))}</h3><div>
          ${bkRow}
          <button class="mrow" type="button" id="pMgrs"><span class="ii">${ic('users')}</span><span class="t"><b>${esc(tr('o_managers'))}</b><small>${esc(tr('o_managers_s'))}</small></span>${pending ? `<span class="tag coral">${esc(tr('o_pending', { n: pending }))}</span>` : ''}${ic('chev', 18)}</button>
          <button class="mrow" type="button" id="pSet"><span class="ii">${ic('gear')}</span><span class="t"><b>${esc(tr('o_settings'))}</b><small>${esc(tr('o_settings_s'))}</small></span>${ic('chev', 18)}</button>
        </div></div><div id="pTeam"></div>` : planner ? `<div class="box"><h3>${esc(tr('op_tools'))}</h3><div>${bkRow}</div></div>` : ''}
        <div class="box"><h3>${ic('globe', 18).replace('class="ic"', 'class="ic" style="display:inline-block;vertical-align:-4px;margin-right:6px"')}${esc(tr('lang_title'))}</h3>
          <div class="seg" id="pLang"><button type="button" data-l="uz" class="${LANG === 'uz' ? 'on' : ''}">O‘zbekcha</button><button type="button" data-l="ru" class="${LANG === 'ru' ? 'on' : ''}">Русский</button></div></div>
        <div class="box"><h3>📍 ${esc(tr('loc_title'))}</h3><p>${esc(tr('loc_notice'))}</p><p>${esc(tr('loc_notice_s'))}</p></div>
        ${(I.TIPS[LANG] || []).length ? `<div class="box"><h3>💡 ${esc(tr('tips_title'))}</h3><div class="list">${I.TIPS[LANG].map((x) => `<div class="it"><div class="t"><b style="white-space:normal">${esc(x.title || '')}</b><small style="white-space:pre-wrap">${esc(x.text || '')}</small></div></div>`).join('')}</div></div>` : ''}
        <div class="brand"><img src="brand/${document.documentElement.getAttribute('data-theme') === 'dark' ? 'wordmark-light' : 'wordmark-dark'}.svg" alt="SUPER AYIQ"></div>
        <p class="hint" style="text-align:center">${esc(tr('app_version', { v: VERSION }))}${MOCK ? ' · mock' : ''}</p>
      </div>`;
    $('pSeg').addEventListener('click', (e) => { const b = e.target.closest('[data-p]'); if (!b) return; S.prof.period = b.dataset.p; haptic('select'); el.querySelectorAll('#pSeg button').forEach((x) => x.classList.toggle('on', x === b)); drawStats(); });
    $('pLang').addEventListener('click', (e) => { const b = e.target.closest('[data-l]'); if (b && b.dataset.l !== LANG) setLang(b.dataset.l); });
    if (owner) { $('pMgrs').addEventListener('click', () => openManagers()); $('pSet').addEventListener('click', () => openSettings()); }
    if (planner) $('pBasket').addEventListener('click', () => openDrivers());
    if (S.prof.stats) drawStats();
    loadStats();
  }
  async function loadStats() {
    try { S.prof.stats = await api('stats', {}); if (S.tab === 'prof') drawStats(); }
    catch (e) { if (S.tab === 'prof' && !S.prof.stats && $('pStats')) { $('pStats').innerHTML = errBox('pRetry'); $('pRetry').onclick = loadStats; } }
  }
  function drawStats() {
    const s = S.prof.stats, el = $('pStats');
    if (!s || !el) return;
    const c = s.periods[S.prof.period], owner = s.scope === 'team';
    const tile = (v, k, cls) => `<div class="tile ${cls || ''}"><b>${esc(v)}</b><small>${esc(tr(k))}</small></div>`;
    el.innerHTML = `<div class="tiles t3">${tile(c.visits, 'c_visits')}${tile(c.calls, 'c_calls')}${tile(c.meetings_held, 'c_meetings_held')}${tile(c.deals_new, 'c_deals_new')}${tile(c.deals_won, 'c_deals_won')}${tile(c.businesses_added, 'c_businesses_added')}</div>
      <div class="tiles" style="margin-top:8px">${tile(money(c.revenue), 'c_revenue', 'money')}${tile(money(c.commission), owner ? 'c_commission' : 'c_commission_my', 'money')}</div>
      <div class="box" style="margin-top:8px"><div class="row"><div><h3>${esc(tr('pipe_title'))}</h3><p>${esc(tr('pipe_line', { n: s.pipeline.open_count, sum: money(s.pipeline.open_amount) }))}</p></div><div style="text-align:right"><small class="muted">${esc(tr('tot_expected'))}</small><div class="amt" style="color:var(--ok)">${esc(money(s.pipeline.expected_commission))}</div></div></div></div>`;
    if (owner && $('pTeam')) {
      const list = s.managers || [];
      $('pTeam').innerHTML = `<div class="box"><h3>${esc(tr('team_title'))} · ${esc(tr('per_' + S.prof.period))}</h3>${list.length ? list.map((m) => {
        const p = m.periods[S.prof.period];
        return `<div class="tm"><div class="row"><b>${esc(m.name)}</b><span>${m.status !== 'faol' ? mgrTag(m.status) : ''}${p.revenue ? `<span class="amt" style="margin-left:6px">${esc(money(p.revenue))}</span>` : ''}</span></div><small>${esc(tr('team_row', { v: p.visits, c: p.calls, m: p.meetings_held, d: p.deals_new, w: p.deals_won }))}</small><small>${esc(tr('tot_open'))}: ${esc(tr('pipe_line', { n: m.pipeline.open_count, sum: money(m.pipeline.open_amount) }))} · ${esc(pctTxt(m.commission_pct))}%</small></div>`;
      }).join('') : `<p>${esc(tr('team_empty'))}</p>`}</div>`;
    }
  }
  function setLang(l) {
    LANG = l === 'ru' ? 'ru' : 'uz';
    document.documentElement.lang = LANG;
    store.set('lang', LANG);
    haptic('select');
    api('lang_set', { lang: LANG }).then(() => store.set('lang_pending', false)).catch(() => store.set('lang_pending', true));
    $('offline').textContent = tr('offline');
    rebuildAll();
    toast(tr('lang_saved'));
  }

  // ---------- owner: managers ----------
  async function openManagers() {
    if (!isOwner()) return;
    const sh = sheet(tr('mg_title'), '<div class="spin" style="margin:20px auto"></div>');
    const draw = async () => {
      const list = await ensureManagers(true);
      if (!S.sheets.includes(sh)) return;
      const groups = [['kutilmoqda', 'mg_pending'], ['faol', 'mg_active'], ['bloklangan', 'mg_blocked']];
      const html = groups.map((g) => {
        const rows = list.filter((m) => m.status === g[0]);
        if (!rows.length) return '';
        return `<div class="sec">${esc(tr(g[1]))} · ${rows.length}</div><div class="box" style="padding-top:2px;padding-bottom:2px">${rows.map((m) => mgrRow(m)).join('')}</div>`;
      }).join('');
      sh.body.innerHTML = list.filter((m) => m.role !== 'owner').length || list.length > 1 ? html : `${html}${emptyBox(tr('mg_title'), tr('mg_empty'))}`;
    };
    const mgrRow = (m) => {
      const own = m.role === 'owner', self = m.tg_id === S.me.tg_id;
      const contact = [m.username ? '@' + esc(m.username) : '', m.phone ? esc(fmtPhone(m.phone)) : ''].filter(Boolean);
      return `<div class="mgr" data-id="${m.tg_id}"><div class="top"><div class="ava s">${esc(initial(dispName(m)))}</div><div class="t"><b>${esc(dispName(m))}${self ? ` (${esc(tr('you'))})` : ''}</b>
        <small>${contact.length ? contact.join(' · ') : 'ID ' + m.tg_id}</small>
        <small>${own ? esc(tr('mg_owner')) + ' · ' : m.can_plan && basketOn() ? '🧺 ' + esc(tr('mg_operator')) + ' · ' : ''}${esc(tr('mg_info', { n: m.assigned_count, d: m.open_deals }))} · ${esc(pctTxt(m.commission_pct))}%${m.last_seen_at ? ' · ' + esc(tr('mg_seen', { when: fmtShort(m.last_seen_at) })) : ''}</small></div>${mgrTag(m.status)}</div>
        <div class="btns">${m.status === 'kutilmoqda' ? `<button class="btn sm good" type="button" data-a="approve">${ic('check', 16)} ${esc(tr('mg_approve'))}</button><button class="btn sm danger" type="button" data-a="reject">${esc(tr('mg_reject'))}</button>`
          // Block is offered for every row but one's own: whether an 'owner' row is still a current owner only the
          // server knows (tg_chatlar); a current owner gets 409 is_owner, a former one is blocked (API §7.24)
          : m.status === 'faol' ? `<button class="btn sm light" type="button" data-a="edit">${ic('edit', 16)} ${esc(tr('edit'))}</button>${self ? '' : `<button class="btn sm danger" type="button" data-a="block">${esc(tr('mg_block'))}</button>`}`
            : `<button class="btn sm light" type="button" data-a="edit">${ic('edit', 16)} ${esc(tr('edit'))}</button><button class="btn sm good" type="button" data-a="unblock">${esc(tr('mg_unblock'))}</button>`}</div></div>`;
    };
    sh.body.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-a]'); if (!b) return;
      const row = b.closest('[data-id]'), id = Number(row.dataset.id), m = (S.mgrs || []).find((x) => x.tg_id === id);
      if (!m) return;
      const a = b.dataset.a;
      const save = async (body, msg) => {
        const r = await busy(b, () => api('manager_save', Object.assign({ tg_id: id }, body)));
        if (!r) return;
        haptic('success');
        toast(r.released ? `${msg} · ${tr('mg_released', { n: r.released })}` : msg);
        await draw(); refreshMe(); S.prof.stats = null; if (S.tab === 'prof') renderProf();
      };
      if (a === 'approve') save({ status: 'faol' }, tr('mg_approved'));
      else if (a === 'reject') { if (await ask(tr('mg_reject_q', { name: dispName(m) }), tr('mg_reject'), true)) save({ status: 'bloklangan' }, tr('mg_rejected')); }
      else if (a === 'unblock') save({ status: 'faol' }, tr('mg_approved'));
      else if (a === 'block') openBlock(m, (body) => save(body, tr('mg_blocked_ok')));
      else if (a === 'edit') openManagerEdit(m, draw);
    });
    await draw();
  }
  function openBlock(m, go) {
    const sh = sheet(tr('mg_block'), `<p style="margin:0">${esc(tr('mg_block_q', { name: dispName(m) }))}</p>
      <label class="toggle"><span>${esc(tr('mg_release'))}</span><input type="checkbox" id="bRel"></label>
      <div class="btns"><button class="btn light" type="button" id="bNo">${esc(tr('cancel'))}</button><button class="btn danger" type="button" id="bYes">${esc(tr('mg_block'))}</button></div>`);
    sh.body.querySelector('#bNo').addEventListener('click', () => closeSheet(sh));
    sh.body.querySelector('#bYes').addEventListener('click', () => { const rel = sh.body.querySelector('#bRel').checked; closeSheet(sh); go({ status: 'bloklangan', release: rel }); });
  }
  function openManagerEdit(m, after) {
    // the operator right (BASKET_CONTRACT §2): fills the managers' baskets; an owner row always has it
    const plan = basketOn() && m.role !== 'owner';
    const sh = sheet(dispName(m), `<label class="f">${esc(tr('mg_name'))}<input class="in" id="eName" maxlength="80" value="${esc(m.name || '')}"></label>
      <label class="f">${esc(tr('mg_pct'))}<input class="in" id="ePct" inputmode="decimal" maxlength="6" value="${esc(pctTxt(m.commission_pct))}"></label>
      <p class="hint">${esc(tr('mg_pct_hint'))}</p>
      ${plan ? `<label class="toggle"><span>🧺 ${esc(tr('mg_plan'))}</span><input type="checkbox" id="ePlan" ${m.can_plan ? 'checked' : ''}></label>` : ''}
      <button class="btn coral" type="button" id="eSave">${esc(tr('save'))}</button>`);
    sh.body.querySelector('#eSave').addEventListener('click', async (e) => {
      const pct = Number(String(sh.body.querySelector('#ePct').value).replace(',', '.'));
      if (!Number.isFinite(pct) || pct < 0 || pct > 50) { haptic('error'); toast(tr('mg_pct_bad')); return; }
      const name = sh.body.querySelector('#eName').value.trim();
      const body = { tg_id: m.tg_id, commission_pct: Math.round(pct * 100) / 100, name: name || null };
      const pl = sh.body.querySelector('#ePlan');
      if (pl && pl.checked !== !!m.can_plan) body.can_plan = pl.checked; // sent only when changed
      const r = await busy(e.currentTarget, () => api('manager_save', body));
      if (!r) return;
      haptic('success'); closeSheet(sh); toast(tr('mg_saved'));
      if (r.manager.tg_id === S.me.tg_id) refreshMe();
      after();
    });
  }

  // ---------- owner: settings ----------
  async function openSettings() {
    if (!isOwner()) return;
    const sh = sheet(tr('s_title'), '<div class="spin" style="margin:20px auto"></div>');
    let s;
    try { s = (await api('settings_get', {})).settings; } catch (e) { toast(errText(e)); closeSheet(sh); return; }
    if (!S.sheets.includes(sh)) return;
    const v = JSON.parse(JSON.stringify(s));
    const draw = () => {
      sh.body.innerHTML = `
        <label class="f">${esc(tr('s_pct'))}<input class="in" id="sPct" inputmode="decimal" value="${esc(pctTxt(v.default_commission_pct))}"></label><p class="hint">${esc(tr('s_pct_hint'))}</p>
        <label class="f">${esc(tr('s_limit'))}<input class="in" id="sLim" inputmode="numeric" value="${esc(v.claim_limit)}"></label>
        <label class="f">${esc(tr('s_reminder'))}<input class="in" id="sRem" inputmode="numeric" value="${esc(v.reminder_minutes)}"></label>
        <label class="toggle"><span>${esc(tr('s_digest'))}</span><input type="checkbox" id="sDig" ${v.digest.enabled ? 'checked' : ''}></label>
        <div class="grid2"><label class="f">${esc(tr('s_morning'))}<input class="in" type="time" id="sMor" value="${esc(v.digest.morning)}"></label><label class="f">${esc(tr('s_evening'))}<input class="in" type="time" id="sEve" value="${esc(v.digest.evening)}"></label></div>
        <div class="sec">${esc(tr('s_days'))}</div>
        <div class="days" id="sDays">${[1, 2, 3, 4, 5, 6, 7].map((d) => `<button type="button" data-d="${d}" class="${v.digest.days.includes(d) ? 'on' : ''}">${esc(I.WD_SHORT[LANG][d - 1])}</button>`).join('')}</div>
        <div class="sec">${esc(tr('s_packages'))}</div><p class="hint">${esc(tr('s_packages_hint'))}</p>
        <div class="vstack" id="sPk" style="gap:6px">${v.packages.map((p, i) => `<div class="pkg"><input class="in" data-pn="${i}" maxlength="80" value="${esc(p.name)}" placeholder="${esc(tr('s_pkg_name'))}"><input class="in" data-pp="${i}" inputmode="numeric" value="${p.price == null ? '' : esc(p.price)}" placeholder="${esc(tr('s_pkg_price'))}"><button class="iconbtn" type="button" data-px="${i}" aria-label="${esc(tr('s_pkg_remove'))}">${ic('close', 16)}</button></div>`).join('')}</div>
        <button class="btn light sm" type="button" id="sPkAdd" ${v.packages.length >= 30 ? 'disabled' : ''}>${ic('plus', 16)} ${esc(tr('s_pkg_add'))}</button>
        <label class="f">${esc(tr('s_center'))}<div class="grid2"><input class="in" id="sLat" inputmode="decimal" value="${esc(v.center.lat)}"><input class="in" id="sLon" inputmode="decimal" value="${esc(v.center.lon)}"></div></label>
        <div class="sticky"><button class="btn coral" type="button" id="sSave">${esc(tr('save'))}</button></div>`;
      const q = (x) => sh.body.querySelector(x);
      const sync = () => {
        sh.body.querySelectorAll('[data-pn]').forEach((x) => { v.packages[+x.dataset.pn].name = x.value; });
        sh.body.querySelectorAll('[data-pp]').forEach((x) => { const d = x.value.replace(/\D/g, ''); v.packages[+x.dataset.pp].price = d ? Number(d) : null; });
        v.default_commission_pct = q('#sPct').value; v.claim_limit = q('#sLim').value; v.reminder_minutes = q('#sRem').value;
        v.digest.enabled = q('#sDig').checked; v.digest.morning = q('#sMor').value; v.digest.evening = q('#sEve').value;
        v.center = { lat: q('#sLat').value, lon: q('#sLon').value };
      };
      q('#sDays').addEventListener('click', (e) => { const x = e.target.closest('[data-d]'); if (!x) return; const d = +x.dataset.d; const i = v.digest.days.indexOf(d); if (i >= 0) v.digest.days.splice(i, 1); else v.digest.days.push(d); x.classList.toggle('on'); haptic('select'); });
      q('#sPkAdd').addEventListener('click', () => { sync(); v.packages.push({ name: '', price: null }); const y = sh.ov.querySelector('.sheet').scrollTop; draw(); sh.ov.querySelector('.sheet').scrollTop = y; });
      q('#sPk').addEventListener('click', (e) => { const x = e.target.closest('[data-px]'); if (!x) return; sync(); v.packages.splice(+x.dataset.px, 1); draw(); });
      q('#sSave').addEventListener('click', async (e) => {
        sync();
        const num = (x) => Number(String(x).replace(',', '.'));
        const body = {
          default_commission_pct: num(v.default_commission_pct), claim_limit: num(v.claim_limit), reminder_minutes: num(v.reminder_minutes),
          digest: { enabled: v.digest.enabled, morning: v.digest.morning, evening: v.digest.evening, days: v.digest.days.slice().sort() },
          packages: v.packages.filter((p) => String(p.name || '').trim()).map((p) => (p.id ? { id: p.id, name: p.name.trim(), price: p.price } : { name: p.name.trim(), price: p.price })),
          center: { lat: num(v.center.lat), lon: num(v.center.lon) },
        };
        const r = await busy(e.currentTarget, () => api('settings_save', body));
        if (!r) return;
        haptic('success'); closeSheet(sh); toast(tr('s_saved'));
        refreshMe();
      });
    };
    draw();
  }

  // ===================================================================
  // Boot
  // ===================================================================
  function stopScreen(titleKey, textKey, extra) {
    let boot = $('boot');
    if (!boot) { boot = document.createElement('div'); boot.id = 'boot'; boot.className = 'boot'; $('app').prepend(boot); }
    document.querySelectorAll('.view').forEach((v) => v.classList.remove('on'));
    $('tabs').hidden = true;
    boot.hidden = false;
    boot.innerHTML = `<img class="bear" src="brand/bear.svg" alt=""><b>${esc(tr(titleKey))}</b><span>${esc(textKey ? tr(textKey) : '')}</span>${extra || ''}<img class="wm" src="brand/${document.documentElement.getAttribute('data-theme') === 'dark' ? 'wordmark-light' : 'wordmark-dark'}.svg" alt="SUPER AYIQ">`;
    const r = $('bootRetry'); if (r) r.addEventListener('click', () => location.reload());
    const c = $('bootClose'); if (c) c.addEventListener('click', () => { try { tg.close(); } catch (e) { /* ignore */ } });
  }
  async function boot() {
    initLang();
    applyTheme();
    setupTelegram();
    $('bootText').textContent = tr('boot_open');
    if (!IN_TG && !MOCK) { stopScreen('boot_tg_title', 'boot_tg_text'); return; }
    if (MOCK) {
      try { await loadScript('mock.js?v=4'); } catch (e) { stopScreen('boot_conn_title', 'err_network'); return; }
      M = window.B2BMock.create(MOCK_AS, { offline: Q.has('offline'), lang: LANG });
      window.__b2b = { mock: M, state: S, offline(v) { M.offline = !!v; window.dispatchEvent(new Event(v ? 'offline' : 'online')); } };
    }
    const closeBtn = IN_TG ? `<button class="btn light" type="button" id="bootClose">${esc(tr('close_app'))}</button>` : '';
    let r = null;
    try { r = await api('me'); }
    catch (e) {
      if (LOCKED.includes(e.code)) forgetCache(); // no offline copy outlives lost access
      if (isNet(e)) { r = store.mine('me'); if (r) S.fromCache = true; else { stopScreen('boot_conn_title', e.code === 'timeout' ? 'err_timeout' : 'err_network', `<button class="btn coral" type="button" id="bootRetry">${esc(tr('retry'))}</button>`); return; } }
      else if (e.code === 'init_data' || e.code === 'origin') { stopScreen('boot_reopen_title', 'boot_reopen_text', closeBtn); return; }
      else if (e.code === 'not_approved') { stopScreen(e.status === 'kutilmoqda' ? 'boot_wait_title' : 'boot_start_title', e.status === 'kutilmoqda' ? 'boot_wait_text' : 'boot_start_text', closeBtn); return; }
      else if (e.code === 'blocked') { stopScreen('boot_blocked_title', 'boot_blocked_text', closeBtn); return; }
      else if (e.code === 'bot_token_missing') { stopScreen('boot_notready_title', 'boot_notready_text', closeBtn); return; }
      else { stopScreen('boot_conn_title', null, `<span>${esc(errText(e))}</span><button class="btn coral" type="button" id="bootRetry">${esc(tr('retry'))}</button>`); return; }
    }
    applyMe(r);
    if (!S.fromCache) store.keep('me', r);
    // the server knows the language the bot writes in; the app follows it unless a change is still unsent
    if (!Q.get('lang') && r.me && (r.me.lang === 'uz' || r.me.lang === 'ru') && r.me.lang !== LANG) {
      if (store.get('lang_pending', false) && !S.fromCache) api('lang_set', { lang: LANG }).then(() => store.set('lang_pending', false)).catch(() => { /* later */ });
      else if (!store.get('lang', '') || !store.get('lang_pending', false)) { LANG = r.me.lang; store.set('lang', LANG); document.documentElement.lang = LANG; }
    }
    S.booted = true;
    S.lastRefresh = Date.now();
    $('boot').remove();
    if (S.offline || S.fromCache) { $('offline').textContent = tr('offline'); $('offline').hidden = false; S.offline = true; }
    window.addEventListener('offline', () => setOffline(true));
    window.addEventListener('online', () => { setOffline(false); refreshMe(); });
    // a quiet location fix (no prompt) so distances show; the first list waits for it at most 1.5 s.
    // It is NOT sent to the server (API §7.3): only the driver's own location actions are.
    await Promise.race([getLocation(false).catch(() => null), sleep(1500)]);
    // deep links (API §11): ?tab=…&business|meeting|deal=<id>, and &basket=1 (the caller's own basket, BASKET_CONTRACT
    // §3.8: the bot's «added to your basket» message); removed after use
    const tabParam = Q.get('tab');
    const TAB_OF = { businesses: 'biz', map: 'map', meetings: 'meet', deals: 'deals', profile: 'prof', managers: 'prof' };
    setTab(TAB_OF[tabParam] || 'biz', true);
    if (tabParam === 'managers' && isOwner()) openManagers();
    const bid = Q.get('business'), mid = Q.get('meeting'), did = Q.get('deal'), bkt = Q.get('basket');
    if (isId(bid)) openBusiness(Number(bid));
    else if (isId(mid)) openMeeting(Number(mid), null, () => { if (S.tab === 'meet') loadMeet(); });
    else if (isId(did)) openDeal(Number(did), null, () => { if (S.tab === 'deals') loadDeals(); });
    else if (bkt === '1') openBasket();
    if (tabParam || bid || mid || did || bkt) {
      const keep = new URLSearchParams();
      ['mock', 'theme', 'lang', 'screen'].forEach((k) => { if (Q.has(k)) keep.set(k, Q.get(k)); });
      const qs = keep.toString().replace(/=(&|$)/g, '$1');
      try { history.replaceState(null, '', location.pathname + (qs ? '?' + qs : '') + location.hash); } catch (e) { /* ignore */ }
    }
    if (SCREEN) runScreen(SCREEN);
    setInterval(() => { if (!document.hidden && !S.sheets.length && Date.now() - S.lastRefresh > 120000) { S.lastRefresh = Date.now(); refreshMe(); } }, 30000);
  }
  // ?screen=<name>: open one screen directly (used for the PNG screenshots and quick checks)
  async function runScreen(name) {
    const waitFor = async (fn) => { for (let i = 0; i < 60; i++) { const v = fn(); if (v) return v; await sleep(100); } return null; };
    if (name === 'map') setTab('map');
    else if (name === 'meetings') setTab('meet');
    else if (name === 'deals') setTab('deals');
    else if (name === 'profile') setTab('prof');
    else if (name === 'managers') { setTab('prof'); openManagers(); }
    else if (name === 'settings') { setTab('prof'); openSettings(); }
    else if (name === 'add') openBizForm(null);
    else if (name === 'filters') openFilters();
    else if (name === 'sort') openSort();
    else if (name === 'business' || name === 'visit') {
      const b = await waitFor(() => S.list.items[0]);
      if (b) { if (name === 'visit') openVisit(b, 'tashrif', null); else openBusiness(b.id); }
    } else if (name === 'meeting') {
      setTab('meet');
      const m = await waitFor(() => S.meet.data && S.meet.data.meetings[0]);
      if (m) openMeeting(m.id, m, () => loadMeet());
    } else if (name === 'deal') {
      setTab('deals');
      const d = await waitFor(() => S.deals.data && S.deals.data.deals[0]);
      if (d) openDeal(d.id, d, () => loadDeals());
    }
  }

  boot().catch((e) => { console.error(e); stopScreen('boot_conn_title', 'err_generic'); });
})();
