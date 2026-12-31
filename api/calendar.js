// Birdhouse Clock: reads a day, a week or the six weeks of a month's page from a calendar, for the Outfit and Calendar pages.
// A web page may not read Google's or Apple's calendar files itself, so the clock hands this the calendar's private link and
// gets back only titles and times. Nothing is kept or written down here. Only calendar files at the services below are opened.
const OK = [
  [/^calendar\.google\.com$/, /^\/calendar\/ical\/.+\.ics$/],
  [/^p\d+-(caldav|calendars|calendarws)\.icloud\.com(\.cn)?$/, /^\/(published|ca\/subscribe)\//],
  [/^outlook\.(live|office|office365)\.com$/, /^\/owa\/calendar\/.+\.ics$/],
];
const MAX = 6e6, DAY = 864e5;
function allowed(s) {
  let u; try { u = new URL(String(s).trim().replace(/^webcals?:/i, 'https:')); } catch (e) { return null; }
  return u.protocol === 'https:' && !u.port && !u.username && OK.some(([h, p]) => h.test(u.hostname) && p.test(u.pathname)) ? u : null;
}
async function get(u) {
  const stop = AbortSignal.timeout(8000);
  for (let hop = 0; hop < 4; hop++) {
    const r = await fetch(u, { redirect: 'manual', signal: stop, headers: { accept: 'text/calendar' } });
    if (r.status >= 300 && r.status < 400) { u = allowed(new URL(r.headers.get('location') || '', u).href); if (!u) throw 0; continue; }     // never led anywhere else
    if (!r.ok || +r.headers.get('content-length') > MAX) throw 0;
    let n = 0; const got = []; for await (const c of r.body) { n += c.length; if (n > MAX) throw 0; got.push(c); }
    const t = Buffer.concat(got).toString('utf8'); if (!/^\s*\uFEFF?\s*BEGIN:VCALENDAR/i.test(t)) throw 0; return t;
  }
  throw 0;
}

// ---- times ---------------------------------------------------------------
// A wall time is held as if it were UTC, so days can be added to it without a clock change getting in the way.
const FM = {}, WIN = { 'Eastern Standard Time': 'America/Toronto', 'Central Standard Time': 'America/Winnipeg', 'Mountain Standard Time': 'America/Edmonton', 'Pacific Standard Time': 'America/Vancouver', 'Atlantic Standard Time': 'America/Halifax', 'Newfoundland Standard Time': 'America/St_Johns', 'GMT Standard Time': 'Europe/London', 'W. Europe Standard Time': 'Europe/Berlin', 'Romance Standard Time': 'Europe/Paris' };
function zone(z, back) { z = WIN[z] || z; try { FM[z] ||= new Intl.DateTimeFormat('en-US', { timeZone: z, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }); return z; } catch (e) { return back; } }
function wall(ms, z) { const p = {}; for (const x of FM[z].formatToParts(ms)) p[x.type] = +x.value; return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second); }
function real(w, z) { let t = w - (wall(w, z) - w); return w - (wall(t, z) - t); }
function when(v, par, tz) {
  const m = /^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)(\d\d)?(Z)?)?/.exec(v); if (!m) return null;
  const w = Date.UTC(+m[1], m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0));
  return m[4] === undefined ? { w, all: true, z: tz } : m[7] ? { w, z: zone('UTC') } : { w, z: zone(par.TZID || tz, tz) };
}

// ---- reading the file ------------------------------------------------------
function read(text, tz) {
  const out = []; let e = null, deep = 0;
  for (const l of text.replace(/\r?\n[ \t]/g, '').split(/\r?\n/)) {
    if (l === 'BEGIN:VEVENT') { e = { ex: [], rd: [] }; deep = 0; continue; }
    if (!e) continue;
    if (l === 'END:VEVENT') { if (e.start) out.push(e); e = null; continue; }
    if (l.startsWith('BEGIN:')) { deep++; continue; } if (l.startsWith('END:')) { deep--; continue; } if (deep) continue;       // an alarm inside an event
    const m = /^([A-Z-]+)((?:;[^=:;]+=(?:"[^"]*"|[^:;]*))*):(.*)$/i.exec(l); if (!m) continue;
    const par = {}; for (const x of m[2].matchAll(/;([^=]+)=("[^"]*"|[^;]*)/g)) par[x[1].toUpperCase()] = x[2].replace(/"/g, '');
    const v = m[3];
    switch (m[1].toUpperCase()) {
      case 'SUMMARY': e.title = v.replace(/\\n/gi, ' ').replace(/\\(.)/g, '$1').trim(); break;
      case 'DTSTART': e.start = when(v, par, tz); break;
      case 'DTEND': e.end = when(v, par, tz); break;
      case 'DURATION': { const d = /^P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?/.exec(v); if (d) e.dur = (((+d[1] || 0) * 7 + (+d[2] || 0)) * 24 * 60 + (+d[3] || 0) * 60 + (+d[4] || 0)) * 6e4; break; }
      case 'RRULE': e.rule = Object.fromEntries(v.toUpperCase().split(';').map(x => x.split('='))); break;
      case 'EXDATE': for (const x of v.split(',')) { const t = when(x, par, tz); if (t) e.ex.push(t); } break;
      case 'RDATE': for (const x of v.split(',')) { const t = when(x, par, tz); if (t) e.rd.push(t); } break;
      case 'RECURRENCE-ID': e.rid = when(v, par, tz); break;
      case 'UID': e.uid = v; break;
      case 'STATUS': e.off = /CANCELLED/i.test(v); break;
    }
  }
  return out;
}
const DN = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
const abs = t => t.all ? t.w : real(t.w, t.z);
// Every wall time at which a repeating event starts, up to a limit.
function* repeats(s, r, until) {
  const step = Math.max(1, +r.INTERVAL || 1), d0 = new Date(s.w), clock = s.w % DAY, base = s.w - clock, by = (r.BYDAY || '').split(',').filter(Boolean).map(x => { const m = /^([+-]?\d+)?(\w\w)$/.exec(x); return m && [+m[1] || 0, DN.indexOf(m[2])]; }).filter(Boolean);
  const nums = k => (r[k] || '').split(',').filter(Boolean).map(Number), md = nums('BYMONTHDAY'), mo = nums('BYMONTH'), pos = nums('BYSETPOS'), wk = Math.max(0, DN.indexOf(r.WKST || 'MO'));
  let last = Infinity; if (r.UNTIL) { const u = when(r.UNTIL, {}, s.z); if (u) last = u.all ? u.w + DAY - 1 : /Z$/.test(r.UNTIL) && !s.all ? wall(u.w, s.z) : u.w; }
  let left = +r.COUNT || Infinity;
  const month = (y, m) => {
    const n = new Date(Date.UTC(y, m + 1, 0)).getUTCDate(), f = new Date(Date.UTC(y, m, 1)).getUTCDay(), days = []; let l;
    if (md.length) { l = md.map(d => d < 0 ? n + 1 + d : d); if (by.length) l = l.filter(d => by.some(b => (f + d - 1) % 7 === b[1])); }
    else if (by.length) { l = []; for (const [k, wd] of by) { const all = []; for (let d = 1 + (wd - f + 7) % 7; d <= n; d += 7) all.push(d); if (!k) l.push(...all); else { const d = k > 0 ? all[k - 1] : all[all.length + k]; if (d) l.push(d); } } }
    else l = [d0.getUTCDate()];
    l = [...new Set(l)].filter(d => d >= 1 && d <= n).sort((a, b) => a - b); if (pos.length) l = pos.map(p => p > 0 ? l[p - 1] : l[l.length + p]).filter(Boolean).sort((a, b) => a - b);
    for (const d of l) days.push(Date.UTC(y, m, d)); return days;
  };
  for (let i = 0; i < 40000; i++) {
    let days, from;
    if (r.FREQ === 'DAILY') { from = base + i * step * DAY; days = [from].filter(d => (!by.length || by.some(b => b[1] === new Date(d).getUTCDay())) && (!mo.length || mo.includes(new Date(d).getUTCMonth() + 1))); }
    else if (r.FREQ === 'WEEKLY') { const w0 = base - (d0.getUTCDay() - wk + 7) % 7 * DAY; from = w0 + i * step * 7 * DAY; days = (by.length ? by.map(b => b[1]) : [d0.getUTCDay()]).map(x => from + (x - wk + 7) % 7 * DAY).sort((a, b) => a - b).filter(d => !mo.length || mo.includes(new Date(d).getUTCMonth() + 1)); }
    else if (r.FREQ === 'MONTHLY') { const m = d0.getUTCMonth() + i * step; from = Date.UTC(d0.getUTCFullYear(), m, 1); const x = new Date(from); days = mo.length && !mo.includes(x.getUTCMonth() + 1) ? [] : month(x.getUTCFullYear(), x.getUTCMonth()); }
    else if (r.FREQ === 'YEARLY') { const y = d0.getUTCFullYear() + i * step; from = Date.UTC(y, 0, 1); days = (mo.length ? mo.map(m => m - 1) : [d0.getUTCMonth()]).sort((a, b) => a - b).flatMap(m => month(y, m)); }
    else return;
    if (from > until) return;
    for (const d of days) { const w = d + clock; if (w < s.w) continue; if (w > last || left-- <= 0) return; if (w > until) return; yield w; }
  }
}
// What happens on each of a few days, as seen in the person's own time zone.
function agenda(text, tz, from, days) {
  tz = zone(tz, zone('UTC')); const f = when(from.replace(/-/g, ''), {}, tz); if (!f) return {};
  const lo = f.w, hi = lo + days * DAY, out = {}, evs = read(text, tz), moved = new Set(evs.filter(e => e.rid && Math.abs(e.rid.w - lo) < (days + 40) * DAY).map(e => e.uid + '|' + abs(e.rid)));
  const put = (e, w) => {
    const s = { ...e.start, w }, len = e.end ? Math.max(0, abs(e.end) - abs(e.start)) : e.dur || (s.all ? DAY : 0), a = s.all ? w : wall(real(w, s.z), tz), b = s.all ? w + Math.max(DAY, len) : a + len;
    for (let d = lo; d < hi; d += DAY) if (a < d + DAY && (b > d || a >= d) && !(!s.all && a < d && b <= d + 6 * 36e5)) (out[new Date(d).toISOString().slice(0, 10)] ||= []).push({ title: (e.title || 'Busy').slice(0, 80), at: s.all || a < d ? -1 : Math.round((a - d) / 6e4) });        // minutes after midnight; -1 for all day. An evening that ends by six the next morning belongs to the day it began on, and is not listed again.
  };
  for (const e of evs) {
    if (e.off) continue;
    const long = e.end ? Math.max(0, e.end.w - e.start.w) : e.dur || 0, near = w => w + long + 2 * DAY >= lo && w <= hi + DAY;       // only what could touch these days is worked out in full
    if (!e.rule && !e.rd.length) { if (near(e.start.w)) put(e, e.start.w); continue; }
    const no = new Set(e.ex.filter(x => near(x.w)).map(abs)), exDay = new Set(e.ex.filter(x => x.all).map(x => x.w)), seen = new Set();
    const one = w => { if (!near(w)) return; const t = abs({ ...e.start, w }); if (seen.has(t) || no.has(t) || exDay.has(w - w % DAY) || moved.has(e.uid + '|' + t)) return; seen.add(t); put(e, w); };
    if (e.rule) for (const w of repeats(e.start, e.rule, hi + DAY)) one(w); else one(e.start.w);
    for (const r of e.rd) one(r.z === e.start.z || r.all ? r.w : wall(abs(r), e.start.z));
  }
  for (const l of Object.values(out)) l.sort((a, b) => a.at - b.at).splice(20);
  return out;
}
module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const no = (n, why) => { res.statusCode = n; res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ error: why })); };
  if (req.method !== 'POST') return no(405, 'post');
  if (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin') return no(403, 'origin');
  let b = null; try { b = req.body; if (typeof b === 'string') b = JSON.parse(b); } catch (e) { } if (!b || typeof b !== 'object') return no(400, 'body');
  const links = Array.isArray(b.links) ? b.links.slice(0, 5).map(allowed) : [], days = Math.min(45, Math.max(1, b.days | 0));      // the Outfit page asks for two days, the Calendar page for the six weeks of a month
  if (!links.length || links.includes(null)) return no(400, 'link'); if (!/^\d{4}-\d\d-\d\d$/.test(b.from) || typeof b.tz !== 'string') return no(400, 'body');
  try {
    const all = await Promise.all(links.map(async u => agenda(await get(u), b.tz, b.from, days))), sum = {};
    for (const a of all) for (const k in a) sum[k] = (sum[k] || []).concat(a[k]).sort((x, y) => x.at - y.at).slice(0, 20);
    res.statusCode = 200; res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ days: sum, n: days }));      // n: how many days this answer covers, so the page knows which days have been read
  } catch (e) { no(502, 'read'); }
};
module.exports.agenda = agenda; module.exports.allowed = allowed;
