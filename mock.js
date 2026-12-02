/* SUPER AYIQ B2B — local preview without Telegram: obviously made-up demo data ("Namuna …", "Misol …",
   phones +998 90 000 00 01 …, example.com links, bloggers @namuna_bloger / @misol_blog / @sinov_vlog) and an in-memory implementation of the SAME API actions as the
   b2b-bot function (docs/API.md §7), with its validation, visibility rules, status side effects and error codes; the visit
   basket «Savat» as docs/BASKET_CONTRACT.md §3.
   Loaded only with ?mock (manager), ?mock=owner, ?mock=operator (the same manager with can_plan), ?mock=empty (and
   ?mock=pending|none|blocked for the boot screens). */
(function (root) {
  'use strict';
  const MIN = 60000, HOUR = 3600000, DAY = 86400000, TZ = 5 * HOUR;
  const CENTER = { lat: 40.3842, lon: 71.7843 };
  const CATS = ['kafe', 'shirinlik', 'bolalar', 'talim', 'gozallik', 'kiyim', 'sport', 'tibbiyot', 'dorixona', 'avto', 'elektronika', 'mebel', 'qurilish', 'oziq', 'toy', 'mehmonxona', 'xizmat', 'boshqa'];
  const STATUSES = ['yangi', 'rejada', 'boglanildi', 'uchrashuv', 'muzokara', 'mijoz', 'rad', 'yopiq'];
  const DONE = ['mijoz', 'rad', 'yopiq'];
  const STAGES = ['yangi', 'taklif', 'kelishildi', 'tolandi', 'yoqotildi'];
  const OPEN = ['yangi', 'taklif', 'kelishildi'];
  const MSTATUS = ['rejada', 'otkazildi', 'kochirildi', 'bekor'];
  const OUTCOMES = ['qiziqdi', 'keyinroq', 'rad', 'egasi_yoq', 'yopiq'];
  const GEO = ['exact', 'street', 'district', 'city'];
  const MSTAT = ['kutilmoqda', 'faol', 'bloklangan'];
  const DISTRICTS = ["Farg'ona shahri", "Marg'ilon shahri", "Quvasoy shahri", "Farg'ona tumani", "Toshloq tumani", "Qo'shtepa tumani",
    "Oltiariq tumani", "Yozyovon tumani", "Uchko'prik tumani", "Quva tumani", "Buvayda tumani", "Rishton tumani"];
  const OWNER_ONLY = ['business_assign', 'deal_paid', 'managers', 'manager_save', 'settings_get', 'settings_save'];

  const iso = (ms) => new Date(ms).toISOString();
  const dkey = (ms) => new Date(ms + TZ).toISOString().slice(0, 10);
  const dstart = (key) => Date.parse(key + 'T00:00:00+05:00');
  const clone = (x) => JSON.parse(JSON.stringify(x));
  const rnd = (x) => Math.floor(x + 0.5);
  const pad2 = (n) => String(n).padStart(2, '0');
  function haversine(lat1, lon1, lat2, lon2) {
    const R = 6371000, r = Math.PI / 180;
    const a = Math.sin((lat2 - lat1) * r / 2) ** 2 + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin((lon2 - lon1) * r / 2) ** 2;
    return Math.round(2 * R * Math.asin(Math.sqrt(a)));
  }
  function Fail(status, error, extra) { this.status = status; this.data = Object.assign({ ok: false, error }, extra || {}); }
  const fail = (s, e, x) => { throw new Fail(s, e, x); };
  const bad = (field) => fail(400, 'bad_request', { field });

  // ---------- input normalisation (API §5) ----------
  const MULTI = ['text', 'note', 'notes', 'result_note', 'purpose', 'reason'];
  function txt(v, field, max) {
    if (v === undefined || v === null) return null;
    if (typeof v !== 'string' && typeof v !== 'number') bad(field);
    let s = String(v);
    const key = field.split('.').pop();
    if (MULTI.includes(key)) { // as the function: blank-line runs shortened, lines past the 20th joined into the 20th
      const lines = s.replace(/\r\n?/g, '\n').split('\n').map((l) => l.replace(/[^\S\n]+/g, ' ').trim());
      s = lines.join('\n').replace(/\n{3,}/g, '\n\n').replace(/^\n+|\n+$/g, '');
      const ls = s.split('\n');
      if (ls.length > 20) s = ls.slice(0, 19).concat([ls.slice(19).join(' ')]).join('\n');
    } else s = s.replace(/\s+/g, ' ').trim();
    if (!s) return null;
    if (max && s.length > max) bad(field);
    return s;
  }
  function int(v, field, min, max, def) {
    if (v === undefined || v === null || v === '') return def;
    const n = typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v.trim()) ? Number(v) : v;
    if (typeof n !== 'number' || !Number.isFinite(n) || Math.floor(n) !== n || n < min || n > max) bad(field);
    return n;
  }
  const clampInt = (v, min, max, def) => { const n = Number(v); if (v == null || !Number.isFinite(n)) return def; return Math.min(max, Math.max(min, Math.floor(n))); };
  const bool = (v) => v === true;
  function arr(v, field) {
    if (v === undefined || v === null) return [];
    const a = typeof v === 'string' ? [v] : Array.isArray(v) ? v : bad(field);
    if (a.length > 30) bad(field);
    return Array.from(new Set(a.map((x) => String(x))));
  }
  function phone(v, field) {
    if (v === undefined) return undefined;
    if (v === null || String(v).trim() === '') return null;
    const d = String(v).replace(/\D/g, '');
    if (d.length === 9) return '+998' + d;
    if (d.length === 12 && d.startsWith('998')) return '+' + d;
    return bad(field);
  }
  function insta(v) {
    if (v === undefined) return undefined;
    if (v === null) return null;
    let s = String(v).trim().replace(/^@/, '').replace(/^https?:\/\//i, '').replace(/^www\./i, '').replace(/^instagram\.com\//i, '').replace(/\?.*$/, '').replace(/\/+$/, '');
    if (!s) return null;
    if (!/^[A-Za-z0-9._]{1,30}$/.test(s)) bad('instagram');
    return s;
  }
  function tgHandle(v) {
    if (v === undefined) return undefined;
    if (v === null) return null;
    if (typeof v !== 'string') bad('telegram');
    const s = v.trim().replace(/^https?:\/\//i, '').replace(/^@+/, '');
    if (!s) return null;
    if (s.length > 100 || /\s/.test(s)) bad('telegram');
    return s;
  }
  function site(v) {
    if (v === undefined) return undefined;
    if (v === null) return null;
    if (typeof v !== 'string') bad('website');
    let s = v.trim();
    if (!s) return null;
    const scheme = /^([a-z][a-z0-9+.-]*):\/\//i.exec(s);
    if (scheme && !/^https?$/i.test(scheme[1])) bad('website');
    if (!scheme) s = 'https://' + s;
    if (s.length > 200 || /\s/.test(s)) bad('website');
    return s;
  }
  function district(v) {
    if (v === undefined) return undefined;
    if (v === null || v === '') return null;
    if (!DISTRICTS.includes(v)) bad('district');
    return v;
  }
  function coords(b, box) {
    const has = (k) => b[k] !== undefined && b[k] !== null && b[k] !== '';
    if (!has('lat') && !has('lon')) return null;
    if (!has('lat')) bad('lat');
    if (!has('lon')) bad('lon');
    const lat = Number(b.lat), lon = Number(b.lon);
    const [la0, la1, lo0, lo1] = box ? [39.5, 41.5, 70.0, 73.5] : [-90, 90, -180, 180];
    if (!Number.isFinite(lat) || lat < la0 || lat > la1) bad('lat');
    if (!Number.isFinite(lon) || lon < lo0 || lon > lo1) bad('lon');
    return { lat, lon };
  }
  function tstamp(v, field) {
    if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2})$/i.test(v.trim())) bad(field);
    const ms = Date.parse(v.trim());
    if (!Number.isFinite(ms)) bad(field);
    return ms;
  }
  function dateStr(v, field) {
    if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v) || !Number.isFinite(Date.parse(v + 'T00:00:00Z'))) bad(field);
    return v;
  }
  const normName = (s) => String(s || '').toLowerCase().replace(/[ʻʼ‘’`´]/g, "'").replace(/\s+/g, ' ').trim();

  // ---------- the made-up world ----------
  // season months per category (data/scoring.json "season": +4, reason season_peak)
  const SEASON = { bolalar: [6, 8, 9, 12], talim: [1, 6, 8, 9], shirinlik: [3, 9, 12], kafe: [3, 12], sport: [1, 5, 9], kiyim: [3, 8, 12], gozallik: [3, 9, 12], toy: [8, 9, 10, 12], tibbiyot: [8], mebel: [9, 10], elektronika: [8, 12] };
  function mockScore(b, today) {
    const parts = [];
    if (b.fresh_at) {
      const age = Math.round((dstart(today) - dstart(b.fresh_at)) / DAY);
      const f = age < -60 ? null : age < 0 ? [45, 'opening_soon'] : age <= 7 ? [45, 'fresh_7d'] : age <= 30 ? [35, 'fresh_30d'] : age <= 90 ? [25, 'fresh_90d'] : age <= 180 ? [15, 'fresh_180d'] : age <= 365 ? [8, 'fresh_365d'] : null;
      if (f) parts.push(f);
    }
    if ((SEASON[b.category] || []).includes(Number(today.slice(5, 7)))) parts.push([4, 'season_peak']);
    if (b.source === 'osm' && b.fresh_basis === 'osm_first_seen') parts.push([4, 'osm_new']);
    if (['bolalar', 'talim', 'kafe', 'shirinlik', 'gozallik', 'sport', 'kiyim', 'toy'].includes(b.category)) parts.push([15, 'cat_fit_high']);
    else if (['tibbiyot', 'mebel', 'elektronika', 'avto', 'mehmonxona', 'oziq', 'xizmat'].includes(b.category)) parts.push([8, 'cat_fit_mid']);
    if (['bolalar', 'talim'].includes(b.category)) parts.push([6, 'kids_audience']);
    if (b.signals.includes('opening_promo')) parts.push([6, 'opening_promo']);
    if (b.phone) parts.push([5, 'has_phone']);
    if (b.instagram) parts.push([4, 'has_instagram']);
    if (b.lat != null && haversine(CENTER.lat, CENTER.lon, b.lat, b.lon) <= 3000) parts.push([5, 'near_center']);
    if (b.is_chain) parts.push([-25, 'chain']);
    if (b.confidence === 'low') parts.push([-10, 'low_confidence']);
    parts.sort((a, c) => Math.abs(c[0]) - Math.abs(a[0]));
    const score = Math.max(0, Math.min(100, parts.reduce((s, p) => s + p[0], 0)));
    return { score, score_reasons: parts.map((p) => p[1]) };
  }

  function seed(mode, now) {
    const today = dkey(now);
    const db = { biz: [], mgr: [], act: [], meet: [], deal: [], bk: [], seq: { biz: 100, act: 1000, meet: 10, deal: 10, bk: 0 } };
    db.settings = { default_commission_pct: 15, packages: [], digest: { morning: '08:30', evening: '20:00', days: [1, 2, 3, 4, 5, 6], enabled: true }, reminder_minutes: 60, claim_limit: 30, center: { lat: CENTER.lat, lon: CENTER.lon } };
    const mk = (tg_id, name, username, ph, role, status, pct, extra) => Object.assign({
      tg_id, name, username, phone: ph, role, status, commission_pct: pct, can_plan: false, lang: 'uz', last_lat: null, last_lon: null, last_loc_at: null,
      last_seen_at: iso(now - 5 * HOUR), created_at: iso(now - 30 * DAY), approved_at: status === 'faol' ? iso(now - 29 * DAY) : null, approved_by: status === 'faol' && role !== 'owner' ? 1 : null,
    }, extra || {});
    db.mgr.push(mk(1, 'Namuna Rahbar', null, null, 'owner', 'faol', 15, { approved_at: iso(now - 30 * DAY) }));
    db.mgr.push(mk(1001, 'Namuna Menejer', 'namuna_menejer_demo', '+998900000091', 'manager', 'faol', 15, { last_lat: 40.3866, last_lon: 71.7869, last_loc_at: iso(now - 2 * HOUR), last_seen_at: iso(now - HOUR) }));
    if (mode === 'empty') return db;
    db.mgr.push(mk(1002, 'Misol Menejer', 'misol_menejer_demo', '+998900000092', 'manager', 'faol', 17.5, { last_seen_at: iso(now - 26 * HOUR) }));
    db.mgr.push(mk(1003, 'Sinov Nomzod', 'sinov_nomzod_demo', '+998900000093', 'manager', 'kutilmoqda', 15, { created_at: iso(now - 3 * HOUR), last_seen_at: null }));
    db.mgr.push(mk(1004, 'Namuna Sobiq', null, '+998900000094', 'manager', 'bloklangan', 15, { last_seen_at: iso(now - 20 * DAY) }));

    const D = DISTRICTS;
    // name, category, district, km north, km east, opened days ago, basis, phone, instagram, status, assignee, geo, chain, confidence, source, landmark, signals
    const rows = [
      ['Namuna Kafe', 'kafe', D[0], 0.4, 0.9, 5, 'opening_post', 1, 1, 'yangi', 0, 'exact', 0, 'high', 'web', 'Namuna bozori yonida', ['opening_promo']],
      ['Namuna Shirinliklar', 'shirinlik', D[0], -0.8, 0.3, 3, 'opening_post', 1, 1, 'yangi', 0, 'exact', 0, 'medium', 'web', "Misol maktabi ro'parasida", []],
      ['Misol Bolalar Dunyosi', 'bolalar', D[0], 1.2, -0.6, 12, 'osm_first_seen', 1, 0, 'yangi', 0, 'exact', 0, 'medium', 'osm', null, []],
      ['Namuna Robototexnika', 'talim', D[0], -1.5, -1.1, 6, 'job_post', 1, 1, 'yangi', 0, 'street', 0, 'medium', 'jobs', 'Namuna savdo markazi, 2-qavat', ['hiring']],
      ["Namuna Go'zallik Saloni", 'gozallik', D[0], 2.1, 1.4, 8, 'opening_post', 1, 1, 'yangi', 0, 'exact', 0, 'high', 'web', null, []],
      ['Namuna Lavash', 'kafe', D[0], 0.2, -2.0, 2, 'opening_post', 1, 0, 'yangi', 0, 'exact', 0, 'medium', 'web', 'Avtobus bekati yonida', ['opening_promo']],
      ['Misol Kiyim Butigi', 'kiyim', D[0], -2.3, 0.8, 40, 'registry_date', 1, 1, 'yangi', 0, 'exact', 0, 'medium', 'registry', null, []],
      ['Namuna Fitnes Klub', 'sport', D[0], 1.8, -2.4, 25, 'osm_tag', 1, 0, 'yangi', 0, 'exact', 0, 'medium', 'osm', null, []],
      ['Namuna Stomatologiya', 'tibbiyot', D[0], -0.3, 2.6, 60, 'registry_date', 1, 0, 'yangi', 0, 'exact', 0, 'high', 'registry', null, []],
      ['Misol Telefonlar', 'elektronika', D[0], 0.9, 0.1, 15, 'osm_first_seen', 0, 0, 'yangi', 0, 'exact', 0, 'medium', 'osm', null, []],
      ['Namuna Tort Studiyasi', 'shirinlik', D[0], -1.1, 1.9, 30, 'opening_post', 1, 1, 'yangi', 0, 'district', 0, 'medium', 'web', null, []],
      ['Misol Barbershop', 'gozallik', D[0], 2.8, 0.2, 18, 'opening_post', 1, 1, 'yangi', 0, 'exact', 0, 'medium', 'web', null, []],
      ["Namuna Bolajon O'yinchoqlari", 'bolalar', D[0], -2.9, -1.7, 90, 'osm_first_seen', 0, 0, 'yangi', 0, 'exact', 0, 'low', 'osm', null, []],
      ['Namuna Tarmoq Market', 'oziq', D[0], 0.6, 1.5, 10, 'opening_post', 1, 0, 'yangi', 0, 'exact', 1, 'high', 'web', null, ['new_branch']],
      ['Misol Klinika', 'tibbiyot', D[0], 3.3, -0.9, 120, 'registry_date', 1, 0, 'yangi', 0, 'exact', 0, 'medium', 'registry', null, []],
      ['Namuna Ingliz Tili Markazi', 'talim', D[0], -0.5, -3.2, 50, 'job_post', 1, 1, 'yangi', 0, 'exact', 0, 'medium', 'jobs', null, ['hiring']],
      ['Misol Fast Food', 'kafe', D[0], 1.6, 2.9, 4, 'osm_first_seen', 0, 0, 'yangi', 0, 'exact', 0, 'low', 'osm', null, []],
      ['Namuna Poyabzal', 'kiyim', D[0], -3.5, 2.2, 9, 'opening_post', 1, 0, 'yangi', 0, 'street', 0, 'medium', 'web', null, []],
      ["Namuna To'yxonasi", 'toy', D[3], -6.0, -2.0, 45, 'opening_post', 1, 1, 'yangi', 0, 'exact', 0, 'medium', 'web', 'Katta yo‘l bo‘yida', []],
      ['Namuna Mebel Saloni', 'mebel', D[4], 7.5, 1.0, 200, 'registry_date', 1, 0, 'yangi', 0, 'exact', 0, 'medium', 'registry', null, []],
      ['Misol Qurilish Mollari', 'qurilish', D[3], -5.2, 4.1, null, 'unknown', 1, 0, 'yangi', 0, 'city', 0, 'low', 'osm', null, []],
      ['Namuna Mehmonxonasi', 'mehmonxona', D[0], 0.1, -0.4, null, 'unknown', 1, 0, 'yangi', 0, 'exact', 0, 'medium', 'osm', null, []],
      ['Namuna Dorixona', 'dorixona', D[0], 2.4, -1.5, 150, 'osm_tag', 1, 0, 'yangi', 0, 'exact', 0, 'medium', 'osm', null, []],
      ['Misol Avto Servis', 'avto', D[5], 3.0, -7.5, 100, 'job_post', 1, 0, 'yangi', 0, 'exact', 0, 'medium', 'jobs', null, []],
      ['Namuna Choyxona', 'kafe', D[1], 9.6, -5.0, 400, 'registry_date', 1, 0, 'yangi', 0, 'exact', 0, 'medium', 'registry', null, []],
      ['Misol Sport Zali', 'sport', D[1], 9.0, -5.8, 35, 'opening_post', 1, 1, 'yangi', 0, 'exact', 0, 'medium', 'web', null, []],
      ['Namuna Bolalar Kiyimi', 'kiyim', D[1], 10.2, -4.4, 7, 'opening_post', 1, 1, 'yangi', 0, 'exact', 0, 'high', 'web', null, ['opening_promo']],
      ['Namuna Xizmat Markazi', 'xizmat', D[2], -9.0, 16.0, 70, 'osm_first_seen', 0, 0, 'yangi', 0, 'exact', 0, 'medium', 'osm', null, []],
      ['Misol Pishiriq', 'shirinlik', D[2], -9.4, 15.2, 20, 'opening_post', 1, 0, 'yangi', 0, 'street', 0, 'medium', 'web', null, []],
      ["Namuna Do'kon", 'boshqa', D[0], -1.9, -0.2, null, 'unknown', 0, 0, 'yangi', 0, 'exact', 0, 'low', 'osm', null, []],
      ["Namuna Kitob va O'yin", 'bolalar', D[4], 6.8, 0.4, 28, 'opening_post', 1, 1, 'yangi', 0, 'exact', 0, 'medium', 'web', null, []],
      ['Namuna Pitsa', 'kafe', D[0], 0.7, -1.2, 14, 'opening_post', 1, 1, 'rejada', 1001, 'exact', 0, 'medium', 'web', null, []],
      ["Misol O'quv Markazi", 'talim', D[0], -1.3, 0.6, 22, 'job_post', 1, 0, 'boglanildi', 1001, 'exact', 0, 'medium', 'jobs', 'Namuna maktabi yonida', []],
      ["Namuna Bolalar Bog'chasi", 'bolalar', D[0], 1.0, 1.1, 33, 'opening_post', 1, 1, 'uchrashuv', 1001, 'exact', 0, 'high', 'web', 'Namuna parki ro‘parasida', []],
      ['Misol Kafe Lounge', 'kafe', D[0], -0.4, -0.7, 19, 'opening_post', 1, 0, 'muzokara', 1001, 'exact', 0, 'medium', 'web', null, []],
      ["Namuna Gul Do'koni", 'xizmat', D[0], 0.3, 0.5, 60, 'osm_tag', 1, 0, 'mijoz', 1001, 'exact', 0, 'medium', 'osm', null, []],
      ['Misol Optika', 'tibbiyot', D[0], 2.0, 0.6, 75, 'registry_date', 1, 0, 'rad', 1001, 'exact', 0, 'medium', 'registry', null, []],
      ['Namuna Shirin Tort', 'shirinlik', D[0], -0.9, -1.6, 11, 'manual', 1, 0, 'muzokara', 1001, 'exact', 0, 'high', 'manual', 'Bozor tomonda, burchakda', ['new_opening']],
      ['Misol Pizza Uy', 'kafe', D[1], 9.8, -5.3, 9, 'opening_post', 1, 0, 'rejada', 1002, 'exact', 0, 'medium', 'web', null, []],
      ['Namuna Sport Maktabi', 'sport', D[0], -2.6, -2.8, 16, 'opening_post', 1, 1, 'uchrashuv', 1002, 'exact', 0, 'medium', 'web', null, []],
      ["Misol Go'zallik", 'gozallik', D[0], 3.1, 2.0, 27, 'opening_post', 1, 1, 'muzokara', 1002, 'exact', 0, 'medium', 'web', null, []],
      ['Namuna Eski Kafe', 'kafe', D[0], 1.4, -0.2, 300, 'registry_date', 1, 0, 'yopiq', 0, 'exact', 0, 'medium', 'registry', null, []],
      // an announced opening (fresh_at 6 days ahead: reason opening_soon, no 🔥) with the pipelines' extra signal codes
      ["Misol O'yin Markazi", 'bolalar', D[0], 0.5, -0.3, -6, 'opening_post', 1, 1, 'yangi', 0, 'exact', 0, 'medium', 'web', 'Namuna savdo markazi yonida', ['coming_soon', 'opening_ceremony', 'has_phone']],
      // first found through a blogger's ad (source instagram, no opening date known; ads below)
      ['Misol Shokolad Uyi', 'shirinlik', D[0], -0.6, 1.2, null, 'unknown', 1, 1, 'yangi', 0, 'street', 0, 'medium', 'instagram', 'Namuna savdo markazi, 1-qavat', []],
      // a registry row without coordinates (km north/east null): the basket lists it last, «manzil noma'lum»
      ['Namuna Tikuv Ustaxonasi', 'xizmat', D[1], null, null, 21, 'registry_date', 1, 0, 'yangi', 0, 'city', 0, 'medium', 'registry', 'Namuna bozori orqasida', []],
    ];
    // raw OSM tags and hours as the OSM pipeline writes them (the app must not show them raw)
    const OSM_TAG = { kafe: 'amenity=fast_food', bolalar: 'shop=toys', elektronika: 'shop=mobile_phone', sport: 'leisure=fitness_centre', dorixona: 'amenity=pharmacy', qurilish: 'shop=doityourself', mehmonxona: 'tourism=hotel', xizmat: 'shop=florist' };
    const HOURS = ['Mo-Su 09:00-21:00', '09:00-21:00', 'Mo-Sa 09:00-18:00; Su off', '24/7'];
    const kmLat = 1 / 111.0, kmLon = 1 / (111.32 * Math.cos(CENTER.lat * Math.PI / 180));
    rows.forEach((r, i) => {
      const n = i + 1, id = 100 + n;
      const lat = r[3] == null ? null : +(CENTER.lat + r[3] * kmLat).toFixed(5), lon = r[4] == null ? null : +(CENTER.lon + r[4] * kmLon).toFixed(5);
      const b = {
        id, name: r[0], category: r[1], subcategory: r[14] === 'osm' ? OSM_TAG[r[1]] || 'shop=yes' : null, address: `Namuna ko'chasi ${n * 3}`, landmark: r[15], district: r[2],
        lat, lon, geo_precision: r[11], phone: r[7] ? `+9989000000${pad2(n)}` : null, phone2: null,
        instagram: r[8] ? `namuna_demo_${pad2(n)}` : null, telegram: null, website: n === 1 ? 'https://example.com' : null,
        opening_hours: n % 3 === 0 ? HOURS[(n / 3) % HOURS.length] : null, source: r[14], source_ref: `${r[14]}/demo-${n}`,
        source_url: r[14] === 'manual' ? null : `https://example.com/namuna/${n}`,
        fresh_at: r[5] == null ? null : dkey(now - r[5] * DAY), fresh_basis: r[6], signals: r[16], is_chain: !!r[12],
        score: 0, score_reasons: [], confidence: r[13],
        evidence: r[14] === 'manual' ? null : r[14] === 'osm' ? `OpenStreetMap node/demo-${n}: ${OSM_TAG[r[1]] || 'shop=yes'}; first seen in OSM ${dkey(now - 30 * DAY)} (v1)` : 'Namuna ma’lumot: demo uchun to‘qilgan dalil.',
        status: r[9], assigned_to: r[10] || null, assigned_at: r[10] ? iso(now - (4 + (n % 3)) * DAY) : null,
        added_by: r[14] === 'manual' ? 1001 : null, notes: null, last_activity_at: null,
        created_at: iso(now - (r[14] === 'manual' ? 3 : 20) * DAY), updated_at: iso(now - 2 * DAY),
        ad_last_at: null, ads: [],
      };
      if (r[14] === 'instagram') { b.source_ref = `ig:${b.instagram}`; b.source_url = `https://example.com/instagram/${b.instagram}/`; }
      if (r[14] === 'manual') { b.score = 20 + (r[5] <= 30 ? 35 : 25); b.score_reasons = [r[5] <= 7 ? 'fresh_7d' : 'fresh_30d', 'manual_added']; }
      else Object.assign(b, mockScore(b, today));
      db.biz.push(b);
    });
    db.seq.biz = 100 + rows.length;
    const byName = (s) => db.biz.find((b) => b.name === s);

    // blogger ads as the import writes them (API §13.2): made-up bloggers, example.com links; newest first, ad_last_at =
    // the newest date, the code blogger_ad added to signals and score_reasons (the score itself is not changed)
    const BLOGGERS = { namuna_bloger: ['Namuna Bloger', 12500], misol_blog: ['Misol Blog', 48300], sinov_vlog: [null, null] };
    let adN = 0;
    const ad = (blogger, ago, kind) => ({
      blogger, blogger_name: BLOGGERS[blogger][0], followers: BLOGGERS[blogger][1],
      url: `https://example.com/instagram/p/${blogger}-${++adN}/`, date: dkey(now - ago * DAY), kind,
    });
    const withAds = (b, list) => {
      b.ads = list.sort((x, y) => (x.date < y.date ? 1 : x.date > y.date ? -1 : 0));
      b.ad_last_at = b.ads[0].date;
      b.signals = b.signals.concat('blogger_ad');
      b.score_reasons = b.score_reasons.concat('blogger_ad');
    };
    withAds(byName('Misol Shokolad Uyi'), [ad('namuna_bloger', 1, 'collab')]);
    withAds(byName('Namuna Kafe'), [ad('namuna_bloger', 3, 'paid_partnership'), ad('misol_blog', 12, 'mention'), ad('sinov_vlog', 26, 'tag')]);
    withAds(byName("Namuna Bolalar Bog'chasi"), [ad('misol_blog', 6, 'tag'), ad('namuna_bloger', 45, 'paid_partnership')]);
    // older than 30 days: no badge, not in the 📣 filter, but the sheet still lists it
    withAds(byName('Namuna Fitnes Klub'), [ad('misol_blog', 45, 'mention')]);
    let aid = 1000;
    const act = (b, mid, kind, ago, extra) => {
      const row = Object.assign({ id: ++aid, business_id: b.id, manager_id: mid, kind, outcome: null, text: null, lat: null, lon: null, meta: {}, created_at: iso(now - ago) }, extra || {});
      db.act.push(row);
      if (!b.last_activity_at || Date.parse(b.last_activity_at) < now - ago) b.last_activity_at = row.created_at;
      return row;
    };
    const claim = (b, mid, ago, name) => {
      act(b, mid, 'tayinlandi', ago, { meta: { from: null, to: mid, from_name: null, to_name: name, via: 'claim' } });
      act(b, mid, 'holat', ago - MIN, { meta: { from: 'yangi', to: 'rejada', via: 'claim' } });
    };
    const P = byName('Namuna Pitsa'), O = byName("Misol O'quv Markazi"), B = byName("Namuna Bolalar Bog'chasi"), K = byName('Misol Kafe Lounge');
    const G = byName("Namuna Gul Do'koni"), OP = byName('Misol Optika'), ST = byName('Namuna Shirin Tort');
    const PZ = byName('Misol Pizza Uy'), SM = byName('Namuna Sport Maktabi'), MG = byName("Misol Go'zallik");
    claim(P, 1001, 2 * DAY, 'Namuna Menejer');
    claim(O, 1001, 4 * DAY, 'Namuna Menejer');
    act(O, 1001, 'tashrif', 3 * DAY, { outcome: 'egasi_yoq', text: "Egasi ertaga 10:00 da bo'ladi", lat: O.lat, lon: O.lon });
    act(O, 1001, 'holat', 3 * DAY - MIN, { meta: { from: 'rejada', to: 'boglanildi', via: 'activity' } });
    act(O, 1001, 'qongiroq', 20 * MIN, { outcome: 'qiziqdi', text: 'Ertaga uchrashamiz' });
    claim(B, 1001, 6 * DAY, 'Namuna Menejer');
    act(B, 1001, 'tashrif', 5 * DAY, { outcome: 'qiziqdi', text: 'Mudira video reklamaga qiziqdi, ota-onalar uchun', lat: B.lat, lon: B.lon });
    act(B, 1001, 'holat', 5 * DAY - MIN, { meta: { from: 'rejada', to: 'boglanildi', via: 'activity' } });
    act(B, 1001, 'holat', 2 * DAY, { meta: { from: 'boglanildi', to: 'uchrashuv', via: 'meeting' } });
    act(B, 1001, 'tashrif', 40 * MIN, { outcome: 'keyinroq', text: 'Mudira tushdan keyin bo‘ladi', lat: B.lat, lon: B.lon });
    claim(K, 1001, 8 * DAY, 'Namuna Menejer');
    act(K, 1001, 'tashrif', 7 * DAY, { outcome: 'qiziqdi', lat: K.lat, lon: K.lon });
    act(K, 1001, 'holat', 7 * DAY - MIN, { meta: { from: 'rejada', to: 'boglanildi', via: 'activity' } });
    act(K, 1001, 'holat', 3 * DAY, { meta: { from: 'boglanildi', to: 'muzokara', via: 'meeting_result' } });
    claim(G, 1001, 15 * DAY, 'Namuna Menejer');
    act(G, 1001, 'holat', DAY, { meta: { from: 'muzokara', to: 'mijoz', via: 'deal_paid' } });
    claim(OP, 1001, 9 * DAY, 'Namuna Menejer');
    act(OP, 1001, 'tashrif', 6 * DAY, { outcome: 'rad', text: 'Reklama kerak emas dedi' });
    act(OP, 1001, 'holat', 6 * DAY - MIN, { meta: { from: 'boglanildi', to: 'rad', via: 'manual' }, text: 'Reklama kerak emas dedi' });
    act(ST, 1001, 'tayinlandi', 3 * DAY, { meta: { from: null, to: 1001, from_name: null, to_name: 'Namuna Menejer', via: 'claim' } });
    act(ST, 1001, 'holat', 2 * DAY, { meta: { from: 'boglanildi', to: 'muzokara', via: 'deal' } });
    claim(PZ, 1002, 3 * DAY, 'Misol Menejer');
    claim(SM, 1002, 5 * DAY, 'Misol Menejer');
    claim(MG, 1002, 7 * DAY, 'Misol Menejer');
    act(MG, 1002, 'tashrif', 30 * MIN, { outcome: 'qiziqdi' });
    act(byName('Misol Bolalar Dunyosi'), 1002, 'izoh', DAY, { text: 'Egasi faqat kechqurun 18:00 dan keyin bo‘ladi' });

    // the visit basket (BASKET_CONTRACT §1): the owner put three free businesses into Namuna Menejer's basket this
    // morning — basket_add assigns a free business to the driver, as business_assign does — one of them without
    // coordinates; a fourth item (his own Namuna Pitsa) was marked done today
    const bk = (b, man, ago, note, extra) => db.bk.push(Object.assign({
      id: ++db.seq.bk, business_id: b.id, manager_id: man, added_by: 1, note: note || null, status: 'kutilmoqda',
      created_at: iso(now - ago), done_at: null, updated_at: iso(now - ago),
    }, extra || {}));
    const put = (b, man, ago, name, note) => {
      Object.assign(b, { assigned_to: man, assigned_at: iso(now - ago), status: 'rejada' });
      act(b, man, 'tayinlandi', ago, { meta: { from: null, to: man, from_name: null, to_name: name, via: 'assign' } });
      act(b, man, 'holat', ago - MIN, { meta: { from: 'yangi', to: 'rejada', via: 'assign' } });
      bk(b, man, ago, note);
    };
    put(byName('Namuna Shirinliklar'), 1001, 3 * HOUR, 'Namuna Menejer', 'Egasi 14:00 dan keyin bo‘ladi, Namuna opani so‘rang');
    put(byName('Misol Shokolad Uyi'), 1001, 3 * HOUR - 5 * MIN, 'Namuna Menejer', null);
    put(byName('Namuna Tikuv Ustaxonasi'), 1001, 3 * HOUR - 10 * MIN, 'Namuna Menejer', 'Manzilni telefon orqali aniqlang');
    const doneAt = Math.max(dstart(today) + MIN, now - 90 * MIN); // still "today" right after midnight
    bk(P, 1001, 5 * HOUR, null, { status: 'bajarildi', done_at: iso(doneAt), updated_at: iso(doneAt) });
    db.seq.act = aid;

    // meetings: Tashkent wall clock helper
    const at = (dayOffset, h, m) => dstart(dkey(now + dayOffset * DAY)) + (h * 60 + (m || 0)) * MIN;
    const up30 = (ms) => Math.ceil(ms / (30 * MIN)) * 30 * MIN;
    let mid = 0;
    const meet = (b, man, startMs, status, extra) => {
      const row = Object.assign({ id: ++mid, business_id: b.id, manager_id: man, starts_at: iso(startMs), duration_min: 30, place: null, purpose: null, status, result_note: null, result_at: null, next_meeting_id: null, created_by: man, created_at: iso(now - 2 * DAY), updated_at: iso(now - 2 * DAY) }, extra || {});
      db.meet.push(row);
      return row;
    };
    meet(B, 1001, Math.max(up30(now + HOUR), at(0, 11)), 'rejada', { place: "Bog'cha ichida", purpose: 'Ochilish videosini taklif qilish' });
    meet(O, 1001, Math.max(up30(now + 3 * HOUR), at(0, 15)), 'rejada', { place: null, purpose: 'Narxlar haqida gaplashish', duration_min: 45 });
    meet(K, 1001, up30(now - 26 * HOUR), 'rejada', { place: 'Kafe ichida', purpose: 'Taklifni ko‘rsatish' });
    meet(P, 1001, at(1, 10), 'rejada', { place: null, purpose: 'Birinchi tanishuv' });
    meet(K, 1001, at(-3, 11), 'otkazildi', { result_note: 'Narxni so‘radi, taklif yuboraman', result_at: iso(at(-3, 12)) });
    meet(OP, 1001, at(-5, 15), 'bekor', { result_note: 'Egasi kelmadi', result_at: iso(at(-5, 15, 30)) });
    meet(SM, 1002, Math.max(up30(now + 2 * HOUR), at(0, 12)), 'rejada', { place: 'Sport zal', purpose: 'Musobaqa videosi' });
    db.seq.meet = mid;

    let did = 0;
    const deal = (b, man, pct, title, amount, stage, extra) => {
      const row = Object.assign({ id: ++did, business_id: b.id, manager_id: man, title, package: null, amount, paid_amount: null, stage, expected_date: null, commission_pct: pct, note: null, lost_reason: null, paid_at: null, paid_confirmed_by: null, closed_at: null, created_by: man, created_at: iso(now - 2 * DAY), updated_at: iso(now - DAY) }, extra || {});
      db.deal.push(row);
      return row;
    };
    const paidAt = dkey(now - DAY).slice(0, 7) === today.slice(0, 7) ? now - DAY : now - HOUR;
    deal(K, 1001, 15, 'Ochilish videosi', 1500000, 'taklif', { expected_date: dkey(now + 8 * DAY) });
    deal(B, 1001, 15, 'Kontent kampaniyasi', 0, 'yangi', { created_at: iso(now - 30 * MIN), updated_at: iso(now - 30 * MIN) });
    deal(G, 1001, 15, "Gul do'koni uchun video", 2000000, 'tolandi', { paid_amount: 2000000, paid_at: iso(paidAt), paid_confirmed_by: 1, closed_at: iso(paidAt), updated_at: iso(paidAt) });
    deal(ST, 1001, 15, 'Tort reklamasi', 1200000, 'kelishildi', { expected_date: dkey(now + 3 * DAY) });
    deal(OP, 1001, 15, 'Optika videosi', 800000, 'yoqotildi', { lost_reason: "Byudjet yo'q", closed_at: iso(now - 6 * DAY), updated_at: iso(now - 6 * DAY) });
    deal(MG, 1002, 17.5, 'Salon reklamasi', 3000000, 'taklif', { expected_date: dkey(now + 5 * DAY) });
    deal(SM, 1002, 17.5, 'Sport maktabi videosi', 2500000, 'tolandi', { paid_amount: 2500000, paid_at: iso(now - 2 * HOUR), paid_confirmed_by: 1, closed_at: iso(now - 2 * HOUR), updated_at: iso(now - 2 * HOUR) });
    db.seq.deal = did;
    return db;
  }

  // ---------- the API ----------
  function create(mode, opts) {
    opts = opts || {};
    const t0 = Date.now();
    const db = seed(mode, t0);
    const isOwner = mode === 'owner';
    const viewer = isOwner ? 1 : 1001;
    const me = () => db.mgr.find((m) => m.tg_id === viewer);
    if (opts.lang === 'ru') me().lang = 'ru';
    if (mode === 'operator') me().can_plan = true;
    // BASKET_CONTRACT §2: the owner, or a faol manager with the operator right, fills baskets
    const planner = () => isOwner || (me().status === 'faol' && me().can_plan === true);
    const now = () => Date.now();
    const today = () => dkey(now());
    const mgr = (id) => db.mgr.find((m) => m.tg_id === Number(id));
    const disp = (id) => { if (id == null) return null; const m = mgr(id); return m ? (m.name || (m.username ? '@' + m.username : 'ID ' + id)) : 'ID ' + id; };
    const visBiz = (b) => isOwner || b.assigned_to == null || b.assigned_to === viewer;
    const visOwn = (x) => isOwner || x.manager_id === viewer;
    const getBiz = (id) => { const b = db.biz.find((x) => x.id === Number(id)); if (!b) fail(404, 'not_found'); if (!visBiz(b)) fail(403, 'not_yours'); return b; };

    function bizOut(b, lat, lon) {
      const o = clone(b);
      o.assigned_name = disp(b.assigned_to);
      o.distance_m = lat != null && b.lat != null ? haversine(lat, lon, b.lat, b.lon) : null;
      if (!isOwner && o.added_by != null && o.added_by !== viewer) o.added_by = null;
      return o;
    }
    const brief = (b) => ({ id: b.id, name: b.name, category: b.category, district: b.district, address: b.address, landmark: b.landmark, lat: b.lat, lon: b.lon, phone: b.phone, status: b.status });
    function meetOut(m) {
      const o = clone(m);
      o.business = brief(db.biz.find((b) => b.id === m.business_id));
      o.manager_name = disp(m.manager_id);
      o.ends_at = iso(Date.parse(m.starts_at) + m.duration_min * MIN);
      o.needs_result = m.status === 'rejada' && Date.parse(o.ends_at) < now();
      return o;
    }
    function dealOut(d) {
      const o = clone(d);
      o.business = brief(db.biz.find((b) => b.id === d.business_id));
      o.manager_name = disp(d.manager_id);
      o.commission_expected = rnd(d.amount * d.commission_pct / 100);
      o.commission_earned = d.stage === 'tolandi' ? rnd((d.paid_amount || 0) * d.commission_pct / 100) : 0;
      return o;
    }
    function mgrOut(m) {
      const o = clone(m);
      o.assigned_count = db.biz.filter((b) => b.assigned_to === m.tg_id).length;
      o.open_deals = db.deal.filter((d) => d.manager_id === m.tg_id && OPEN.includes(d.stage)).length;
      o.can_plan = m.role === 'owner' || m.can_plan === true;
      return o;
    }
    // ---- the visit basket (BASKET_CONTRACT §3) ----
    const activeBk = (businessId) => db.bk.find((k) => k.business_id === businessId && k.status === 'kutilmoqda');
    // a basket item: the business in the list shape of `businesses` (newest 2 ads, distance_m when lat/lon were given)
    function bkOut(k, c) {
      const b = bizOut(db.biz.find((x) => x.id === k.business_id), c && c.lat, c && c.lon);
      b.ads = b.ads.slice(0, 2);
      return { id: k.id, business_id: k.business_id, manager_id: k.manager_id, note: k.note, added_by: k.added_by, added_by_name: disp(k.added_by), created_at: k.created_at, business: b };
    }
    // every faol manager row (owners included) with his active items and the items closed today (Tashkent), by name
    function driversOut() {
      return db.mgr.filter((m) => m.status === 'faol').map((m) => ({
        tg_id: m.tg_id, name: m.name, username: m.username, can_plan: m.role === 'owner' || m.can_plan === true,
        waiting: db.bk.filter((k) => k.manager_id === m.tg_id && k.status === 'kutilmoqda').length,
        done_today: db.bk.filter((k) => k.manager_id === m.tg_id && k.status === 'bajarildi' && k.done_at && dkey(Date.parse(k.done_at)) === today()).length,
      })).sort((a, c) => (disp(a.tg_id) < disp(c.tg_id) ? -1 : disp(a.tg_id) > disp(c.tg_id) ? 1 : 0));
    }
    // business detail §3.6: the active item, for a planner and for the item's driver; null for others
    function basketOf(b) {
      const k = activeBk(b.id);
      if (!k || !(planner() || k.manager_id === viewer)) return null;
      return { id: k.id, manager_id: k.manager_id, manager_name: disp(k.manager_id), note: k.note, created_at: k.created_at, added_by_name: disp(k.added_by) };
    }
    const closeBk = (k) => { k.status = 'bajarildi'; k.done_at = iso(now()); k.updated_at = k.done_at; };
    // API §15.5: the business leaves its driver (assigned elsewhere, released, closed) → its open item is removed,
    // unless it already waits in the new assignee's basket
    const dropBk = (x, keep) => { const k = activeBk(x.id); if (k && k.manager_id !== keep) { k.status = 'olib_tashlandi'; k.updated_at = iso(now()); } };
    function addAct(b, kind, extra) {
      const row = Object.assign({ id: ++db.seq.act, business_id: b.id, manager_id: viewer, kind, outcome: null, text: null, lat: null, lon: null, meta: {}, created_at: iso(now()) }, extra || {});
      db.act.push(row);
      return row;
    }
    function setStatus(b, to, via, text, actor) {
      if (b.status === to) return;
      addAct(b, 'holat', { manager_id: actor == null ? viewer : actor, meta: { from: b.status, to, via }, text: text || null });
      b.status = to; b.updated_at = iso(now());
    }
    function assign(b, to, via) {
      const from = b.assigned_to;
      if (from === to) return;
      // a free business is assigned through b2b_claim_business, which writes its rows as the assignee (API §5.2);
      // re-assign, release and block are written as the acting user
      const actor = from == null && to != null ? to : viewer;
      b.assigned_to = to; b.assigned_at = to == null ? null : iso(now()); b.updated_at = iso(now());
      addAct(b, 'tayinlandi', { manager_id: actor, meta: { from, to, from_name: disp(from), to_name: disp(to), via } });
      if (via === 'auto') return;
      if (to != null && b.status === 'yangi') setStatus(b, 'rejada', via, null, actor);
      if (to == null && b.status === 'rejada') setStatus(b, 'yangi', via, null, actor);
    }
    // what a manager sees of other people (API §6): no colleague's coordinates or Telegram ids
    function actFor(a) {
      const o = Object.assign(clone(a), { manager_name: disp(a.manager_id) });
      if (isOwner) return o;
      if (o.manager_id !== viewer) { o.manager_id = null; o.lat = null; o.lon = null; }
      if (o.kind === 'tayinlandi') { delete o.meta.from; delete o.meta.to; }
      return o;
    }
    const held = (b) => { if (!isOwner && b.assigned_to !== viewer) fail(403, 'not_yours'); return b; };
    const touch = (b) => { b.last_activity_at = iso(now()); };
    function faolManager(id, field) {
      const m = mgr(id);
      if (!m || m.status !== 'faol') bad(field);
      return m;
    }
    function ownerOnlyId(v, field) { // manager may only send his own id
      if (v === undefined || v === null) return null;
      const n = Number(v);
      if (!isOwner && n !== viewer) fail(403, 'forbidden');
      return n;
    }

    // filters shared by businesses / map_points
    function filterBiz(b) {
      const q = txt(b.q, 'q', 100000);
      const qq = q ? normName(q.slice(0, 100)) : null;
      const qd = q ? q.replace(/\D/g, '') : '';
      const cats = arr(b.category, 'category'); cats.forEach((c) => { if (!CATS.includes(c)) bad('category'); });
      const dists = arr(b.district, 'district');
      let sts = arr(b.status, 'status'); sts.forEach((s) => { if (!STATUSES.includes(s)) bad('status'); });
      if (!sts.length) sts = STATUSES.filter((s) => s !== 'yopiq');
      const fresh = b.fresh_days == null ? null : int(b.fresh_days, 'fresh_days', 1, 3650, null);
      const since = fresh ? dkey(dstart(today()) - fresh * DAY) : null;
      // blogger ads: ad_days 1–365, advertised:true = 30, ad_days wins (API §7.4)
      const adDays = b.ad_days != null ? int(b.ad_days, 'ad_days', 1, 365, null) : bool(b.advertised) ? 30 : null;
      const adSince = adDays ? dkey(dstart(today()) - adDays * DAY) : null;
      const mine = bool(b.mine), free = bool(b.free), hasPhone = bool(b.has_phone);
      const asg = isOwner && b.assigned_to != null ? Number(b.assigned_to) : null;
      return db.biz.filter((x) => visBiz(x)
        && (!qq || [x.name, x.address, x.landmark, x.subcategory, x.instagram, x.telegram].some((s) => s && normName(s).includes(qq)) || (qd.length >= 3 && [x.phone, x.phone2].some((p) => p && p.replace(/\D/g, '').includes(qd))))
        && (!cats.length || cats.includes(x.category)) && (!dists.length || dists.includes(x.district)) && sts.includes(x.status)
        && (!since || (x.fresh_at && x.fresh_at >= since)) && (!adSince || (x.ad_last_at && x.ad_last_at >= adSince))
        && (!mine || x.assigned_to === viewer) && (!free || x.assigned_to == null)
        && (asg == null || x.assigned_to === asg) && (!hasPhone || x.phone));
    }
    const desc = (a, b) => (a === b ? 0 : a == null ? 1 : b == null ? -1 : a < b ? 1 : -1);
    // priority (API §7.4): status group, then advertised by a blogger within 30 days (newest ad first), then score
    const adGroup = (x) => (x.ad_last_at && x.ad_last_at >= dkey(dstart(today()) - 30 * DAY) ? 0 : 1);
    const SORTS = {
      priority: (a, b) => (DONE.includes(a.status) - DONE.includes(b.status)) || (adGroup(a) - adGroup(b))
        || (adGroup(a) === 0 ? desc(a.ad_last_at, b.ad_last_at) : 0) || (b.score - a.score) || desc(a.fresh_at, b.fresh_at) || (b.id - a.id),
      fresh: (a, b) => desc(a.fresh_at, b.fresh_at) || (b.score - a.score) || (b.id - a.id),
      near: (a, b) => ((a.distance_m == null) - (b.distance_m == null)) || ((a.distance_m || 0) - (b.distance_m || 0)) || (b.score - a.score) || (b.id - a.id),
      recent_activity: (a, b) => desc(a.last_activity_at, b.last_activity_at) || (b.score - a.score) || (b.id - a.id),
    };
    function stamps(range, key) {
      const t = today();
      const s = dstart(t), d = new Date(s + TZ);
      if (range === 'today') return [s, s + DAY];
      if (range === 'week') { const wd = (d.getUTCDay() + 6) % 7; return [s - wd * DAY, s - wd * DAY + 7 * DAY]; }
      if (range === 'month') { const y = d.getUTCFullYear(), mo = d.getUTCMonth(); return [Date.parse(`${y}-${pad2(mo + 1)}-01T00:00:00+05:00`), Date.parse(`${mo === 11 ? y + 1 : y}-${pad2(mo === 11 ? 1 : mo + 2)}-01T00:00:00+05:00`)]; }
      const s2 = dstart(key); return [s2, s2 + DAY];
    }
    function counters(mid, period) {
      const [a, z] = stamps(period);
      const inP = (v) => { const ms = Date.parse(v); return ms >= a && ms < z; };
      const won = db.deal.filter((d) => d.manager_id === mid && d.stage === 'tolandi' && d.paid_at && inP(d.paid_at));
      return {
        visits: db.act.filter((x) => x.manager_id === mid && x.kind === 'tashrif' && inP(x.created_at)).length,
        calls: db.act.filter((x) => x.manager_id === mid && x.kind === 'qongiroq' && inP(x.created_at)).length,
        meetings_held: db.meet.filter((m) => m.manager_id === mid && m.status === 'otkazildi' && inP(m.starts_at)).length,
        deals_new: db.deal.filter((d) => d.manager_id === mid && inP(d.created_at)).length,
        deals_won: won.length,
        revenue: won.reduce((s, d) => s + d.paid_amount, 0),
        commission: won.reduce((s, d) => s + rnd(d.paid_amount * d.commission_pct / 100), 0),
        businesses_added: db.biz.filter((b) => b.source === 'manual' && b.added_by === mid && inP(b.created_at)).length,
      };
    }
    function pipeline(ids) {
      const open = db.deal.filter((d) => ids.includes(d.manager_id) && OPEN.includes(d.stage));
      return { open_count: open.length, open_amount: open.reduce((s, d) => s + d.amount, 0), expected_commission: open.reduce((s, d) => s + rnd(d.amount * d.commission_pct / 100), 0) };
    }
    const sumC = (list) => list.reduce((s, c) => { Object.keys(c).forEach((k) => { s[k] = (s[k] || 0) + c[k]; }); return s; }, {});
    function settingsOut() { return clone(db.settings); }

    function meetingCounts(scope) {
      const t = today(), n = now();
      return {
        today: scope.filter((m) => dkey(Date.parse(m.starts_at)) === t && m.status !== 'bekor').length,
        upcoming: scope.filter((m) => m.status === 'rejada' && Date.parse(m.starts_at) >= n).length,
        needs_result: scope.filter((m) => meetOut(m).needs_result).length,
      };
    }
    function meetingCreateChecks(b, managerId) {
      if (!visBiz(b)) fail(403, 'not_yours');
      if (b.assigned_to == null) assign(b, managerId, 'auto');
      else if (b.assigned_to !== managerId) fail(409, 'taken');
    }

    const A = {
      me() {
        const m = me();
        m.last_seen_at = iso(now());
        const scopeM = db.meet.filter(visOwn), scopeD = db.deal.filter(visOwn);
        const vis = db.biz.filter((b) => visBiz(b) && b.status !== 'yopiq');
        const tally = (key) => { const c = {}; vis.forEach((b) => { if (b[key] != null) c[b[key]] = (c[b[key]] || 0) + 1; }); return Object.keys(c).map((k) => [k, c[k]]).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)); };
        const out = mgrOut(m); out.role = isOwner ? 'owner' : 'manager'; out.can_plan = planner();
        const s = db.settings;
        return {
          me: out,
          settings: { packages: clone(s.packages), claim_limit: s.claim_limit, reminder_minutes: s.reminder_minutes, center: clone(s.center), default_commission_pct: s.default_commission_pct },
          counts: {
            my_businesses: db.biz.filter((b) => b.assigned_to === viewer && !DONE.includes(b.status)).length,
            meetings_today: meetingCounts(scopeM).today, needs_result: meetingCounts(scopeM).needs_result,
            open_deals: scopeD.filter((d) => OPEN.includes(d.stage)).length,
            pending_managers: isOwner ? db.mgr.filter((x) => x.status === 'kutilmoqda').length : 0,
            basket: db.bk.filter((k) => k.manager_id === viewer && k.status === 'kutilmoqda').length,
          },
          facets: { districts: tally('district').map((x) => ({ name: x[0], count: x[1] })), categories: tally('category').map((x) => ({ code: x[0], count: x[1] })) },
          server_time: iso(now()), today: today(),
        };
      },
      lang_set(b) { if (!['uz', 'ru'].includes(b.lang)) bad('lang'); me().lang = b.lang; return { lang: b.lang }; },
      location_update(b) {
        const c = coords(b, false); if (!c) bad('lat');
        const m = me(); m.last_lat = c.lat; m.last_lon = c.lon; m.last_loc_at = iso(now());
        return { last_loc_at: m.last_loc_at };
      },
      businesses(b) {
        const sort = b.sort == null ? 'priority' : b.sort;
        if (!SORTS[sort]) bad('sort');
        const c = coords(b, false);
        if (sort === 'near' && !c) fail(400, 'need_location');
        const limit = clampInt(b.limit, 1, 100, 30), offset = clampInt(b.offset, 0, 10000, 0);
        const rows = filterBiz(b).map((x) => bizOut(x, c && c.lat, c && c.lon)).sort(SORTS[sort]);
        // list items carry only the newest 2 ads (the business action returns all)
        return { items: rows.slice(offset, offset + limit).map((x) => Object.assign(x, { ads: x.ads.slice(0, 2) })), total: rows.length, limit, offset };
      },
      map_points(b) {
        const limit = clampInt(b.limit, 1, 3000, 2000);
        const rows = filterBiz(b).filter((x) => x.lat != null).sort(SORTS.priority);
        return {
          points: rows.slice(0, limit).map((x) => ({ id: x.id, lat: x.lat, lon: x.lon, name: x.name, category: x.category, score: x.score, status: x.status, assigned: x.assigned_to == null ? 'free' : x.assigned_to === viewer ? 'me' : 'other', approx: x.geo_precision !== 'exact', phone: x.phone || null, ad_last_at: x.ad_last_at || null })),
          total: rows.length, capped: rows.length > limit,
        };
      },
      business(b) {
        const x = getBiz(int(b.id, 'id', 1, 9e15));
        const c = coords(b, false);
        const bo = bizOut(x, c && c.lat, c && c.lon), bk = basketOf(x);
        bo.basket = bk; // API §15.5: the same BasketRef at the top level and inside the detail's business
        return {
          business: bo,
          activity: db.act.filter((r) => r.business_id === x.id).sort((p, q) => Date.parse(q.created_at) - Date.parse(p.created_at) || q.id - p.id).slice(0, 100).map(actFor),
          meetings: db.meet.filter((m) => m.business_id === x.id && visOwn(m)).sort((p, q) => Date.parse(q.starts_at) - Date.parse(p.starts_at)).slice(0, 50).map(meetOut),
          deals: db.deal.filter((d) => d.business_id === x.id && visOwn(d)).sort((p, q) => Date.parse(q.created_at) - Date.parse(p.created_at)).map(dealOut),
          basket: bk,
        };
      },
      business_add(b) {
        const name = txt(b.name, 'name', 120); if (!name || name.length < 2) bad('name');
        if (!CATS.includes(b.category)) bad('category');
        const c = coords(b, true);
        if (b.geo_precision != null && !GEO.includes(b.geo_precision)) bad('geo_precision');
        const p1 = phone(b.phone, 'phone'), p2 = phone(b.phone2, 'phone2');
        const isNew = bool(b.is_new_opening);
        let opened = null;
        if (isNew && b.opened_on != null) {
          opened = dateStr(b.opened_on, 'opened_on');
          const age = (dstart(today()) - dstart(opened)) / DAY;
          if (age < 0 || age > 3650) bad('opened_on');
        }
        let assignee = null, via = 'claim';
        if (isOwner) { if (b.assigned_to != null) { assignee = faolManager(b.assigned_to, 'assigned_to').tg_id; via = 'assign'; } }
        else {
          if (b.assigned_to != null && Number(b.assigned_to) !== viewer) fail(403, 'forbidden');
          if (b.claim == null || b.claim === true || b.assigned_to != null) assignee = viewer; // only true or absent claims
        }
        const row = {
          id: 0, name, category: b.category, subcategory: txt(b.subcategory, 'subcategory', 80), address: txt(b.address, 'address', 200),
          landmark: txt(b.landmark, 'landmark', 200), district: district(b.district) || null, lat: c ? c.lat : null, lon: c ? c.lon : null,
          geo_precision: b.geo_precision || (c ? 'exact' : 'city'), phone: p1 || null, phone2: p2 || null, instagram: insta(b.instagram) || null,
          telegram: tgHandle(b.telegram) || null, website: site(b.website) || null, opening_hours: txt(b.opening_hours, 'opening_hours', 120),
          source: 'manual', source_ref: `manual/${viewer}/${now()}`, source_url: null, fresh_at: isNew ? (opened || today()) : null,
          fresh_basis: isNew ? 'manual' : 'unknown', signals: isNew ? ['new_opening'] : [], is_chain: false, score: 20, score_reasons: ['manual_added'],
          confidence: 'high', evidence: null, status: 'yangi', assigned_to: null, assigned_at: null, added_by: viewer,
          notes: txt(b.notes, 'notes', 2000), last_activity_at: null, created_at: iso(now()), updated_at: iso(now()),
          ad_last_at: null, ads: [],
        };
        if (isNew) {
          const age = Math.round((dstart(today()) - dstart(row.fresh_at)) / DAY);
          const f = age <= 7 ? [45, 'fresh_7d'] : age <= 30 ? [35, 'fresh_30d'] : age <= 90 ? [25, 'fresh_90d'] : age <= 180 ? [15, 'fresh_180d'] : age <= 365 ? [8, 'fresh_365d'] : null;
          if (f) { row.score = Math.min(100, 20 + f[0]); row.score_reasons = [f[1], 'manual_added']; }
        }
        // duplicate check over ALL businesses
        const phones = [row.phone, row.phone2].filter(Boolean);
        const dups = db.biz.filter((x) => phones.some((p) => p === x.phone || p === x.phone2)
          || (row.lat != null && x.lat != null && haversine(row.lat, row.lon, x.lat, x.lon) <= 60 && normName(x.name) === normName(row.name)))
          .sort((p, q) => p.id - q.id);
        if (dups.length) {
          const allVisible = dups.every(visBiz);
          if (!(bool(b.force) && allVisible)) fail(409, 'duplicate', { duplicate_id: dups[0].id, duplicate_visible: visBiz(dups[0]) });
        }
        row.id = ++db.seq.biz;
        db.biz.push(row);
        if (assignee != null) assign(row, assignee, via);
        return { business: bizOut(row) };
      },
      business_update(b) {
        const id = int(b.id, 'id', 1, 9e15);
        const set = {};
        if (b.name !== undefined) { const v = txt(b.name, 'name', 120); if (!v || v.length < 2) bad('name'); set.name = v; }
        if (b.category !== undefined) { if (!CATS.includes(b.category)) bad('category'); set.category = b.category; }
        ['subcategory:80', 'address:200', 'landmark:200', 'opening_hours:120', 'notes:2000'].forEach((s) => { const [k, n] = s.split(':'); if (b[k] !== undefined) set[k] = txt(b[k], k, +n); });
        if (b.district !== undefined) set.district = district(b.district);
        if (b.lat !== undefined || b.lon !== undefined) {
          if ((b.lat === null) !== (b.lon === null)) bad(b.lat === null ? 'lat' : 'lon');
          const c = coords(b, true); set.lat = c ? c.lat : null; set.lon = c ? c.lon : null;
        }
        if (b.geo_precision !== undefined) { if (!GEO.includes(b.geo_precision)) bad('geo_precision'); set.geo_precision = b.geo_precision; }
        else if (set.lat != null) set.geo_precision = 'exact'; // a new point without a precision is a GPS fix (API §7.8)
        if (b.phone !== undefined) set.phone = phone(b.phone, 'phone');
        if (b.phone2 !== undefined) set.phone2 = phone(b.phone2, 'phone2');
        if (b.instagram !== undefined) set.instagram = insta(b.instagram);
        if (b.telegram !== undefined) set.telegram = tgHandle(b.telegram);
        if (b.website !== undefined) set.website = site(b.website);
        if (b.is_chain !== undefined && b.is_chain !== null) { if (!isOwner) fail(403, 'forbidden'); set.is_chain = bool(b.is_chain); }
        const x = held(getBiz(id)); // a manager edits only his own (claim a free one first)
        Object.assign(x, set, { updated_at: iso(now()) });
        return { business: bizOut(x) };
      },
      business_status(b) {
        int(b.id, 'id', 1, 9e15);
        if (!STATUSES.includes(b.status)) bad('status');
        const x = held(getBiz(b.id));
        if (b.status === 'mijoz' && !isOwner) fail(403, 'forbidden');
        setStatus(x, b.status, 'manual', txt(b.note, 'note', 1000));
        if (b.status === 'yopiq') dropBk(x);
        return { business: bizOut(x) };
      },
      business_claim(b) {
        const x = db.biz.find((y) => y.id === Number(b.id));
        if (!x) fail(404, 'not_found');
        if (x.assigned_to === viewer) return { already: true, business: bizOut(x) };
        if (x.assigned_to != null) fail(409, 'taken');
        if (!isOwner) {
          const limit = db.settings.claim_limit;
          if (db.biz.filter((y) => y.assigned_to === viewer && ['yangi', 'rejada'].includes(y.status)).length >= limit) fail(409, 'limit', { limit });
        }
        assign(x, viewer, 'claim');
        return { already: false, business: bizOut(x) };
      },
      business_release(b) {
        const x = db.biz.find((y) => y.id === Number(b.id));
        if (!x) fail(404, 'not_found');
        if (x.assigned_to == null) return { already: true, business: bizOut(x) };
        if (!isOwner && x.assigned_to !== viewer) fail(403, 'not_yours');
        assign(x, null, 'release');
        dropBk(x);
        return { already: false, business: bizOut(x) };
      },
      business_assign(b) {
        const x = db.biz.find((y) => y.id === Number(b.id));
        if (!x) fail(404, 'not_found');
        const to = b.manager_id == null ? null : faolManager(b.manager_id, 'manager_id').tg_id;
        if (x.assigned_to === to) return { already: true, business: bizOut(x) };
        assign(x, to, 'assign');
        dropBk(x, to);
        return { already: false, business: bizOut(x) };
      },
      activity_add(b) {
        const x = getBiz(int(b.business_id, 'business_id', 1, 9e15));
        if (!['tashrif', 'qongiroq', 'izoh'].includes(b.kind)) bad('kind');
        let outcome = null;
        if (b.kind === 'izoh') { if (b.outcome != null) bad('outcome'); }
        else { if (!OUTCOMES.includes(b.outcome)) bad('outcome'); outcome = b.outcome; }
        const text = txt(b.text, 'text', 1000);
        if (b.kind === 'izoh' && !text) bad('text');
        const c = coords(b, false);
        if (!isOwner && x.assigned_to == null && b.kind !== 'izoh') assign(x, viewer, 'auto');
        const row = addAct(x, b.kind, { outcome, text, lat: c ? c.lat : null, lon: c ? c.lon : null });
        touch(x);
        if (b.kind !== 'izoh' && ['yangi', 'rejada'].includes(x.status)) setStatus(x, 'boglanildi', 'activity');
        if (b.kind === 'tashrif' && c) { const m = me(); m.last_lat = c.lat; m.last_lon = c.lon; m.last_loc_at = iso(now()); }
        if (b.kind === 'tashrif') { const k = activeBk(x.id); if (k) closeBk(k); } // a visit closes the basket item (§3.5)
        return { activity: Object.assign(clone(row), { manager_name: disp(row.manager_id) }), business: bizOut(x) };
      },
      meetings(b) {
        const range = b.range == null ? 'today' : b.range;
        if (!['today', 'upcoming', 'past', 'date'].includes(range)) bad('range');
        const day = range === 'date' ? dateStr(b.date, 'date') : null;
        let scope = db.meet.filter(visOwn);
        if (isOwner && b.manager_id != null) scope = scope.filter((m) => m.manager_id === Number(b.manager_id));
        const sts = arr(b.status, 'status'); sts.forEach((s) => { if (!MSTATUS.includes(s)) bad('status'); });
        const n = now(), t = today();
        let rows;
        const asc = (p, q) => Date.parse(p.starts_at) - Date.parse(q.starts_at);
        if (range === 'today') rows = scope.filter((m) => dkey(Date.parse(m.starts_at)) === t).sort(asc);
        else if (range === 'upcoming') rows = scope.filter((m) => m.status === 'rejada' && Date.parse(m.starts_at) >= n).sort(asc).slice(0, 200);
        else if (range === 'past') rows = scope.filter((m) => Date.parse(m.starts_at) < n).sort((p, q) => asc(q, p)).slice(0, 100);
        else rows = scope.filter((m) => dkey(Date.parse(m.starts_at)) === day).sort(asc);
        if (sts.length) rows = rows.filter((m) => sts.includes(m.status));
        return { meetings: rows.map(meetOut), counts: meetingCounts(scope) };
      },
      meeting(b) {
        const m = db.meet.find((x) => x.id === Number(b.id));
        if (!m) fail(404, 'not_found');
        if (!visOwn(m)) fail(403, 'not_yours');
        return { meeting: meetOut(m) };
      },
      meeting_save(b) {
        const n = now();
        const when = (v, f) => { const ms = tstamp(v, f); if (ms < n - DAY || ms > n + 366 * DAY) bad(f); return ms; };
        if (b.id == null) {
          const x = db.biz.find((y) => y.id === Number(b.business_id));
          if (!x) fail(404, 'not_found');
          if (b.starts_at == null) bad('starts_at');
          const st = when(b.starts_at, 'starts_at');
          const dur = int(b.duration_min, 'duration_min', 5, 600, 30);
          const place = txt(b.place, 'place', 200), purpose = txt(b.purpose, 'purpose', 300);
          let man = ownerOnlyId(b.manager_id, 'manager_id');
          if (man == null) man = viewer;
          faolManager(man, 'manager_id');
          meetingCreateChecks(x, man);
          const row = { id: ++db.seq.meet, business_id: x.id, manager_id: man, starts_at: iso(st), duration_min: dur, place, purpose, status: 'rejada', result_note: null, result_at: null, next_meeting_id: null, created_by: viewer, created_at: iso(n), updated_at: iso(n) };
          db.meet.push(row);
          if (!['uchrashuv', 'muzokara', 'mijoz'].includes(x.status)) setStatus(x, 'uchrashuv', 'meeting');
          touch(x);
          return { meeting: meetOut(row) };
        }
        const m = db.meet.find((x) => x.id === Number(b.id));
        if (!m) fail(404, 'not_found');
        if (!visOwn(m)) fail(403, 'not_yours');
        if (m.status !== 'rejada') fail(409, 'meeting_closed');
        if (b.business_id != null && Number(b.business_id) !== m.business_id) bad('business_id');
        if (b.starts_at !== undefined) m.starts_at = iso(when(b.starts_at, 'starts_at'));
        if (b.duration_min !== undefined) m.duration_min = int(b.duration_min, 'duration_min', 5, 600, 30);
        if (b.place !== undefined) m.place = txt(b.place, 'place', 200);
        if (b.purpose !== undefined) m.purpose = txt(b.purpose, 'purpose', 300);
        if (b.manager_id != null) {
          const man = ownerOnlyId(b.manager_id, 'manager_id');
          if (man !== m.manager_id) { faolManager(man, 'manager_id'); const x = db.biz.find((y) => y.id === m.business_id); meetingCreateChecks(x, man); m.manager_id = man; }
        }
        m.updated_at = iso(n);
        return { meeting: meetOut(m) };
      },
      meeting_result(b) {
        const m = db.meet.find((x) => x.id === Number(b.id));
        if (!m) fail(404, 'not_found');
        if (!['otkazildi', 'kochirildi', 'bekor'].includes(b.result)) bad('result');
        const note = txt(b.note, 'note', 1000);
        if (b.result === 'kochirildi' && (b.next == null || typeof b.next !== 'object')) bad('next');
        if (b.next != null && typeof b.next !== 'object') bad('next');
        if (!visOwn(m)) fail(403, 'not_yours');
        if (m.status !== 'rejada') fail(409, 'meeting_closed');
        const n = now();
        let next = null;
        if (b.next) {
          const nx = b.next;
          if (nx.starts_at == null) bad('next.starts_at');
          const st = tstamp(nx.starts_at, 'next.starts_at');
          if (st <= n || st > n + 366 * DAY) bad('next.starts_at');
          next = {
            id: 0, business_id: m.business_id, manager_id: m.manager_id, starts_at: iso(st),
            duration_min: nx.duration_min === undefined ? m.duration_min : int(nx.duration_min, 'next.duration_min', 5, 600, 30),
            place: nx.place === undefined ? m.place : txt(nx.place, 'next.place', 200), purpose: nx.purpose === undefined ? m.purpose : txt(nx.purpose, 'next.purpose', 300),
            status: 'rejada', result_note: null, result_at: null, next_meeting_id: null, created_by: viewer, created_at: iso(n), updated_at: iso(n),
          };
        }
        Object.assign(m, { status: b.result, result_note: note, result_at: iso(n), updated_at: iso(n) });
        if (next) { next.id = ++db.seq.meet; db.meet.push(next); m.next_meeting_id = next.id; }
        const x = db.biz.find((y) => y.id === m.business_id);
        if (b.result === 'otkazildi' && ['yangi', 'rejada', 'boglanildi', 'uchrashuv'].includes(x.status)) setStatus(x, 'muzokara', 'meeting_result');
        if (b.result === 'bekor' && !next && x.status === 'uchrashuv') setStatus(x, 'boglanildi', 'meeting_result');
        touch(x);
        return { meeting: meetOut(m), next: next ? meetOut(next) : null };
      },
      deals(b) {
        const st = arr(b.stage, 'stage'); st.forEach((s) => { if (!STAGES.includes(s)) bad('stage'); });
        const limit = clampInt(b.limit, 1, 500, 300);
        let rows = db.deal.filter(visOwn);
        if (isOwner && b.manager_id != null) rows = rows.filter((d) => d.manager_id === Number(b.manager_id));
        if (b.business_id != null) rows = rows.filter((d) => d.business_id === Number(b.business_id));
        if (st.length) rows = rows.filter((d) => st.includes(d.stage));
        rows = rows.map(dealOut).sort((p, q) => Date.parse(q.updated_at) - Date.parse(p.updated_at));
        const by = {}; STAGES.forEach((s) => { by[s] = { count: 0, amount: 0 }; });
        rows.forEach((d) => { by[d.stage].count++; by[d.stage].amount += d.amount; });
        const open = rows.filter((d) => OPEN.includes(d.stage)), paid = rows.filter((d) => d.stage === 'tolandi');
        return {
          deals: rows.slice(0, limit),
          totals: { by_stage: by, open_count: open.length, open_amount: open.reduce((s, d) => s + d.amount, 0), expected_commission: open.reduce((s, d) => s + d.commission_expected, 0), paid_amount: paid.reduce((s, d) => s + (d.paid_amount || 0), 0), commission_earned: paid.reduce((s, d) => s + d.commission_earned, 0) },
        };
      },
      deal(b) {
        const d = db.deal.find((y) => y.id === int(b.id, 'id', 1, 9e15));
        if (!d) fail(404, 'not_found');
        if (!visOwn(d)) fail(403, 'not_yours');
        return { deal: dealOut(d) };
      },
      deal_save(b) {
        const n = now();
        const create = b.id == null;
        const stageIn = (v) => {
          if (v === undefined || v === null) return undefined;
          if (v === 'tolandi') { if (!isOwner) fail(403, 'forbidden'); bad('stage'); }
          if (!OPEN.includes(v)) bad('stage');
          return v;
        };
        // as the function: on create an absent/empty title takes the default; on update it cannot be cleared
        const title = b.title === undefined ? undefined : txt(b.title, 'title', 120);
        if (title != null && title.length < 2) bad('title');
        if (!create && b.title !== undefined && title == null) bad('title');
        const pkg = b.package === undefined ? undefined : txt(b.package, 'package', 80);
        if (!create && b.amount === null) bad('amount');
        const amount = b.amount === undefined ? undefined : int(b.amount, 'amount', 0, 1e10, 0);
        const exp = b.expected_date === undefined ? undefined : b.expected_date === null || b.expected_date === '' ? null : dateStr(b.expected_date, 'expected_date');
        const note = b.note === undefined ? undefined : txt(b.note, 'note', 1000);
        const stage = stageIn(b.stage);
        if (b.id == null) {
          const x = db.biz.find((y) => y.id === Number(b.business_id));
          if (!x) fail(404, 'not_found');
          let man = ownerOnlyId(b.manager_id, 'manager_id');
          if (man == null) man = viewer;
          const mm = faolManager(man, 'manager_id');
          meetingCreateChecks(x, man);
          const row = { id: ++db.seq.deal, business_id: x.id, manager_id: man, title: title || 'Kontent kampaniyasi', package: pkg || null, amount: amount || 0, paid_amount: null, stage: stage || 'yangi', expected_date: exp || null, commission_pct: mm.commission_pct, note: note || null, lost_reason: null, paid_at: null, paid_confirmed_by: null, closed_at: null, created_by: viewer, created_at: iso(n), updated_at: iso(n) };
          db.deal.push(row);
          if (!['muzokara', 'mijoz'].includes(x.status)) setStatus(x, 'muzokara', 'deal');
          touch(x);
          return { deal: dealOut(row) };
        }
        const d = db.deal.find((y) => y.id === Number(b.id));
        if (!d) fail(404, 'not_found');
        if (!visOwn(d)) fail(403, 'not_yours');
        if (d.stage === 'tolandi') fail(409, 'deal_closed');
        if (d.stage === 'yoqotildi') { if (!stage) fail(409, 'deal_closed'); d.closed_at = null; d.lost_reason = null; }
        if (title != null) d.title = title;
        if (pkg !== undefined) d.package = pkg;
        if (amount !== undefined) d.amount = amount;
        if (exp !== undefined) d.expected_date = exp;
        if (note !== undefined) d.note = note;
        if (stage) d.stage = stage;
        if (b.manager_id != null) {
          const man = ownerOnlyId(b.manager_id, 'manager_id');
          if (man !== d.manager_id) { const mm = faolManager(man, 'manager_id'); const x = db.biz.find((y) => y.id === d.business_id); meetingCreateChecks(x, man); d.manager_id = man; d.commission_pct = mm.commission_pct; }
        }
        d.updated_at = iso(n);
        return { deal: dealOut(d) };
      },
      deal_paid(b) {
        const d = db.deal.find((y) => y.id === Number(b.id));
        if (!d) fail(404, 'not_found');
        const amt = int(b.paid_amount, 'paid_amount', 1, 1e10, null);
        if (amt == null) bad('paid_amount');
        const n = now();
        let at = n;
        if (b.paid_at != null) {
          at = typeof b.paid_at === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(b.paid_at) ? Date.parse(b.paid_at + 'T12:00:00+05:00') : tstamp(b.paid_at, 'paid_at');
          if (!Number.isFinite(at) || at > n + DAY) bad('paid_at');
        }
        Object.assign(d, { stage: 'tolandi', paid_amount: amt, paid_at: iso(at), paid_confirmed_by: viewer, closed_at: d.closed_at || iso(n), updated_at: iso(n) });
        if (b.note !== undefined && b.note !== null) d.note = txt(b.note, 'note', 1000);
        const x = db.biz.find((y) => y.id === d.business_id);
        if (x.status !== 'mijoz') setStatus(x, 'mijoz', 'deal_paid');
        touch(x);
        return { deal: dealOut(d) };
      },
      deal_lost(b) {
        const d = db.deal.find((y) => y.id === Number(b.id));
        if (!d) fail(404, 'not_found');
        const reason = txt(b.reason, 'reason', 500);
        if (!visOwn(d)) fail(403, 'not_yours');
        if (d.stage === 'tolandi') fail(409, 'deal_closed');
        if (d.stage === 'yoqotildi') { d.lost_reason = reason; return { deal: dealOut(d) }; }
        Object.assign(d, { stage: 'yoqotildi', lost_reason: reason, closed_at: iso(now()), updated_at: iso(now()) });
        touch(db.biz.find((y) => y.id === d.business_id));
        return { deal: dealOut(d) };
      },
      stats() {
        const per = (id) => ({ today: counters(id, 'today'), week: counters(id, 'week'), month: counters(id, 'month') });
        if (!isOwner) return { scope: 'me', periods: per(viewer), pipeline: pipeline([viewer]), commission_pct: me().commission_pct };
        const team = db.mgr.filter((m) => m.status === 'faol' || m.status === 'bloklangan');
        const list = team.map((m) => ({ tg_id: m.tg_id, name: disp(m.tg_id), username: m.username, role: m.role, status: m.status, commission_pct: m.commission_pct, periods: per(m.tg_id), pipeline: pipeline([m.tg_id]) }))
          .sort((a, b) => b.periods.month.revenue - a.periods.month.revenue || b.periods.month.visits - a.periods.month.visits || (a.name < b.name ? -1 : 1));
        const periods = {}; ['today', 'week', 'month'].forEach((p) => { periods[p] = sumC(list.map((m) => m.periods[p])); });
        return { scope: 'team', periods, pipeline: pipeline(team.map((m) => m.tg_id)), managers: list };
      },
      managers(b) {
        const st = arr(b.status, 'status'); st.forEach((s) => { if (!MSTAT.includes(s)) bad('status'); });
        const rank = { kutilmoqda: 0, faol: 1, bloklangan: 2 };
        return {
          managers: db.mgr.filter((m) => !st.length || st.includes(m.status)).map(mgrOut).sort((a, c) => rank[a.status] - rank[c.status]
            || (a.status === 'kutilmoqda' ? Date.parse(c.created_at) - Date.parse(a.created_at) : 0) || (disp(a.tg_id) < disp(c.tg_id) ? -1 : 1)),
        };
      },
      manager_save(b) {
        const id = int(b.tg_id, 'tg_id', 1, 9e15);
        if (b.status !== undefined && b.status !== null && !MSTAT.includes(b.status)) bad('status');
        if (b.commission_pct !== undefined && b.commission_pct !== null) {
          const p = Number(b.commission_pct);
          if (!Number.isFinite(p) || p < 0 || p > 50 || Math.round(p * 100) !== p * 100) bad('commission_pct');
        }
        const name = b.name === undefined ? undefined : txt(b.name, 'name', 80);
        if (b.can_plan != null && typeof b.can_plan !== 'boolean') bad('can_plan'); // the operator right (BASKET_CONTRACT §2)
        const m = mgr(id);
        if (!m) fail(404, 'not_found');
        const changed = !!b.status && b.status !== m.status;
        if (changed && m.role === 'owner') fail(409, 'is_owner'); // checked before anything is written (the mock has no stale owners)
        if (name !== undefined) m.name = name;
        if (b.commission_pct != null) m.commission_pct = Number(b.commission_pct);
        if (b.can_plan != null) m.can_plan = b.can_plan;
        if (changed) {
          if (b.status === 'faol') { m.approved_at = iso(now()); m.approved_by = viewer; }
          m.status = b.status;
        }
        let released = 0;
        if (bool(b.release) && m.status === 'bloklangan') { // also for an already blocked manager, as the function
          db.biz.filter((x) => x.assigned_to === m.tg_id && x.status !== 'mijoz').forEach((x) => { assign(x, null, 'block'); released++; });
        }
        return { manager: mgrOut(m), released };
      },
      settings_get() { return { settings: settingsOut() }; },
      settings_save(b) {
        const s = db.settings, next = clone(s);
        if (b.default_commission_pct !== undefined) { const p = Number(b.default_commission_pct); if (!Number.isFinite(p) || p < 0 || p > 50 || Math.round(p * 100) !== p * 100) bad('default_commission_pct'); next.default_commission_pct = p; }
        if (b.packages !== undefined) {
          if (!Array.isArray(b.packages) || b.packages.length > 30) bad('packages');
          const used = new Set();
          const items = b.packages.map((p, i) => { // as the function: ids checked in order (no duplicates), then p1, p2, … for the rest
            if (!p || typeof p !== 'object' || Array.isArray(p)) bad(`packages.${i}`);
            const name = txt(p.name, `packages.${i}.name`, 80); if (!name) bad(`packages.${i}.name`);
            const price = p.price == null ? null : int(p.price, `packages.${i}.price`, 0, 1e10, null);
            let id = null;
            if (p.id != null && p.id !== '') {
              if (typeof p.id !== 'string' || !/^[a-z0-9_-]{1,32}$/.test(p.id) || used.has(p.id)) bad(`packages.${i}.id`);
              id = p.id; used.add(id);
            }
            return { id, name, price };
          });
          let k = 1;
          items.forEach((it) => { if (it.id) return; while (used.has('p' + k)) k++; it.id = 'p' + k; used.add(it.id); });
          next.packages = items;
        }
        if (b.digest !== undefined) {
          if (!b.digest || typeof b.digest !== 'object') bad('digest');
          const hm = (v, f) => { if (typeof v !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(v)) bad(f); return v; };
          if (b.digest.morning !== undefined) next.digest.morning = hm(b.digest.morning, 'digest.morning');
          if (b.digest.evening !== undefined) next.digest.evening = hm(b.digest.evening, 'digest.evening');
          if (b.digest.days !== undefined) { const d = Array.isArray(b.digest.days) ? Array.from(new Set(b.digest.days.map(Number))) : []; if (!d.length || d.some((x) => !(x >= 1 && x <= 7 && Math.floor(x) === x))) bad('digest.days'); next.digest.days = d.sort(); }
          if (b.digest.enabled !== undefined) next.digest.enabled = bool(b.digest.enabled);
        }
        if (b.reminder_minutes !== undefined) { if (b.reminder_minutes === null) bad('reminder_minutes'); next.reminder_minutes = int(b.reminder_minutes, 'reminder_minutes', 10, 240, null); }
        if (b.claim_limit !== undefined) { if (b.claim_limit === null) bad('claim_limit'); next.claim_limit = int(b.claim_limit, 'claim_limit', 1, 500, null); }
        if (b.center !== undefined) { const c = b.center && coords(b.center, true); if (!c) bad('center'); next.center = c; }
        db.settings = next;
        return { settings: settingsOut() };
      },

      // ---- the visit basket (BASKET_CONTRACT §3) ----
      basket(b) {
        const c = coords(b, false);
        let mid = viewer; // a non-planner's manager_id is ignored: his own items
        if (planner()) {
          if (b.manager_id == null) return { manager_id: null, items: [], drivers: driversOut() };
          mid = int(b.manager_id, 'manager_id', 1, 9e15);
        }
        const asc = (p, q) => Date.parse(p.created_at) - Date.parse(q.created_at) || p.id - q.id;
        // a non-planner never sees an item whose business went to a colleague after it was added (API §15.1)
        const seen = (k) => { const x = db.biz.find((y) => y.id === k.business_id); return !!x && (planner() || [null, viewer].includes(x.assigned_to)); };
        const items = db.bk.filter((k) => k.manager_id === mid && k.status === 'kutilmoqda' && seen(k)).map((k) => bkOut(k, c))
          .sort((p, q) => (c ? ((p.business.distance_m == null) - (q.business.distance_m == null)) || ((p.business.distance_m || 0) - (q.business.distance_m || 0)) : 0) || asc(p, q))
          .slice(0, 200);
        const out = { manager_id: mid, items };
        if (planner()) out.drivers = driversOut();
        return out;
      },
      basket_add(b) {
        if (!planner()) fail(403, 'forbidden');
        const to = faolManager(b.manager_id == null ? null : int(b.manager_id, 'manager_id', 1, 9e15), 'manager_id').tg_id;
        if (!Array.isArray(b.business_ids) || b.business_ids.length < 1 || b.business_ids.length > 50) bad('business_ids');
        const ids = [...new Set(b.business_ids.map((v) => int(v, 'business_ids', 1, 9e15)))]; // duplicates dropped (API §15.2)
        const note = txt(b.note, 'note', 300);
        let added = 0, moved = 0;
        const results = ids.map((id) => {
          const x = db.biz.find((y) => y.id === id);
          if (!x) return { business_id: id, result: 'not_found' };
          if (x.status === 'yopiq') return { business_id: id, result: 'closed' };
          if (x.assigned_to != null && x.assigned_to !== to && !isOwner) return { business_id: id, result: 'assigned_other' };
          if (x.assigned_to !== to) assign(x, to, 'assign'); // free → claimed for him; the owner re-assigns another's
          const k = activeBk(x.id);
          if (k && k.manager_id === to) return { business_id: id, result: 'already' };
          if (k) { k.manager_id = to; k.updated_at = iso(now()); moved++; return { business_id: id, result: 'moved' }; }
          db.bk.push({ id: ++db.seq.bk, business_id: x.id, manager_id: to, added_by: viewer, note, status: 'kutilmoqda', created_at: iso(now()), done_at: null, updated_at: iso(now()) });
          added++;
          return { business_id: id, result: 'added' };
        });
        // (the function also sends the driver ONE Telegram message when added + moved > 0 and he is not the caller)
        return { added, moved, results };
      },
      basket_remove(b) {
        if (!planner()) fail(403, 'forbidden');
        const k = db.bk.find((x) => x.id === int(b.id, 'id', 1, 9e15));
        if (!k || k.status !== 'kutilmoqda') return { removed: false, already: true };
        k.status = 'olib_tashlandi'; k.updated_at = iso(now()); // the business stays assigned
        return { removed: true, already: false };
      },
      basket_done(b) {
        const k = db.bk.find((x) => x.id === int(b.id, 'id', 1, 9e15));
        if (!k) fail(404, 'not_found');
        if (k.manager_id !== viewer && !planner()) fail(403, 'not_yours');
        if (k.status !== 'kutilmoqda') return { done: false, already: true };
        closeBk(k);
        return { done: true, already: false };
      },
    };

    const api = {
      offline: !!opts.offline,
      latency: opts.latency == null ? 220 : opts.latency,
      call(action, body) {
        return new Promise((resolve, reject) => {
          setTimeout(() => {
            if (api.offline) { const e = new Error('network'); e.network = true; reject(e); return; }
            try {
              if (mode === 'none') throw new Fail(403, 'not_approved', { status: 'none' });
              if (mode === 'pending') throw new Fail(403, 'not_approved', { status: 'kutilmoqda' });
              if (mode === 'blocked') throw new Fail(403, 'blocked');
              if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Fail(400, 'bad_json');
              if (!A[action]) throw new Fail(404, 'unknown_action');
              if (OWNER_ONLY.includes(action) && !isOwner) throw new Fail(403, 'forbidden');
              const out = A[action](clone(body));
              resolve({ status: 200, data: clone(Object.assign({ ok: true }, out)) });
            } catch (e) {
              if (e instanceof Fail) resolve({ status: e.status, data: e.data });
              else { console.warn('[mock]', action, e); resolve({ status: 500, data: { ok: false, error: 'server' } }); }
            }
          }, api.latency);
        });
      },
    };
    return api;
  }

  root.B2BMock = { create };
})(window);
