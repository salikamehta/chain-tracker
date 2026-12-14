// A small iCalendar reader: enough to list the events in a window of days from a Google, Outlook or Apple
// calendar's private address, including repeating events (RRULE), skipped dates (EXDATE) and moved ones
// (RECURRENCE-ID). Times come back as dates and HH:MM in the person's own time zone.

const unfold = s => s.replace(/\r\n/g, '\n').replace(/\n[ \t]/g, '');
const unesc = s => s.replace(/\\n/gi, '\n').replace(/\\([,;\\])/g, '$1').trim();

function prop(line) {
  const i = line.indexOf(':'); if (i < 0) return null;
  const head = line.slice(0, i).split(';'), value = line.slice(i + 1);
  const params = {}; for (const p of head.slice(1)) { const [k, v] = p.split('='); if (k) params[k.toUpperCase()] = (v || '').replace(/^"|"$/g, ''); }
  return { name: head[0].toUpperCase(), params, value };
}

export function parseEvents(text) {
  const out = []; let ev = null, depth = 0;
  for (const line of unfold(String(text || '')).split('\n')) {
    const p = prop(line.trim()); if (!p) continue;
    if (p.name === 'BEGIN') { if (p.value === 'VEVENT') { ev = { exdates: [] }; depth = 0; } else if (ev) depth++; continue; }
    if (p.name === 'END') { if (p.value === 'VEVENT' && ev) { out.push(ev); ev = null; } else if (ev) depth--; continue; }
    if (!ev || depth) continue; // skip VALARM etc inside the event
    const v = p.value;
    switch (p.name) {
      case 'UID': ev.uid = v; break;
      case 'SUMMARY': ev.title = unesc(v); break;
      case 'LOCATION': ev.location = unesc(v); break;
      case 'STATUS': ev.status = v.toUpperCase(); break;
      case 'TRANSP': ev.transp = v.toUpperCase(); break;
      case 'DTSTART': ev.start = { v, tz: p.params.TZID, date: p.params.VALUE === 'DATE' || /^\d{8}$/.test(v) }; break;
      case 'DTEND': ev.end = { v, tz: p.params.TZID, date: p.params.VALUE === 'DATE' || /^\d{8}$/.test(v) }; break;
      case 'RRULE': ev.rrule = Object.fromEntries(v.split(';').map(kv => kv.split('=')).filter(x => x[0]).map(([k, x]) => [k.toUpperCase(), x])); break;
      case 'EXDATE': for (const x of v.split(',')) ev.exdates.push({ v: x, tz: p.params.TZID, date: p.params.VALUE === 'DATE' || /^\d{8}$/.test(x) }); break;
      case 'RECURRENCE-ID': ev.recur = { v, tz: p.params.TZID, date: p.params.VALUE === 'DATE' || /^\d{8}$/.test(v) }; break;
    }
  }
  return out.filter(e => e.uid && e.start);
}

// Time zone arithmetic with Intl only
function offsetMs(tz, ms) {
  try {
    const f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
    const p = Object.fromEntries(f.formatToParts(new Date(ms)).map(x => [x.type, x.value]));
    return Date.UTC(+p.year, p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(ms / 1000) * 1000;
  } catch { return null; }
}
const validTz = tz => { try { new Intl.DateTimeFormat('en', { timeZone: tz }); return true; } catch { return false; } };
// Wall-clock time in a zone -> UTC ms
function wallToUtc(y, mo, d, h, mi, tz) {
  const guess = Date.UTC(y, mo - 1, d, h, mi);
  if (!tz) return guess;
  const o1 = offsetMs(tz, guess - (offsetMs(tz, guess) || 0)); return guess - (o1 || 0);
}
// UTC ms -> { day: 'YYYY-MM-DD', time: 'HH:MM' } in a zone
function local(ms, tz) {
  const x = new Date(ms + (offsetMs(tz, ms) || 0)).toISOString();
  return { day: x.slice(0, 10), time: x.slice(11, 16) };
}
const parts = v => { const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?/.exec(v || ''); return m && { y: +m[1], mo: +m[2], d: +m[3], h: +(m[4] || 0), mi: +(m[5] || 0), z: !!m[7] }; };
const ymd = (y, mo, d) => new Date(Date.UTC(y, mo - 1, d)).toISOString().slice(0, 10);
const addDays = (day, n) => { const t = new Date(day + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
const dayNum = day => Math.round(Date.parse(day + 'T00:00:00Z') / 864e5);
const WD = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];

// The calendar days a repeating event falls on (in the event's own zone), up to `until` (inclusive)
function occurrences(startDay, rule, until) {
  const freq = (rule.FREQ || '').toUpperCase(), iv = Math.max(1, +rule.INTERVAL || 1);
  const count = +rule.COUNT || 0;
  const ruleEnd = rule.UNTIL ? (p => p && ymd(p.y, p.mo, p.d))(parts(rule.UNTIL)) : null;
  const stop = ruleEnd && ruleEnd < until ? ruleEnd : until;
  const byday = (rule.BYDAY || '').split(',').filter(Boolean).map(x => { const m = /^([+-]?\d+)?([A-Z]{2})$/.exec(x.toUpperCase()); return m && { n: m[1] ? +m[1] : 0, wd: WD.indexOf(m[2]) }; }).filter(Boolean);
  const bymd = (rule.BYMONTHDAY || '').split(',').filter(Boolean).map(Number);
  const s = new Date(startDay + 'T00:00:00Z'), sN = dayNum(startDay), sWd = s.getUTCDay();
  const wkst = Math.max(0, WD.indexOf((rule.WKST || 'MO').toUpperCase()));
  const weekOf = n => Math.floor((n - ((sN - ((sWd - wkst + 7) % 7)))) / 7);
  const out = []; let seen = 0;
  for (let n = sN, i = 0; i < 20000; n++, i++) {
    const day = new Date(n * 864e5).toISOString().slice(0, 10); if (day > stop) break;
    const t = new Date(n * 864e5), wd = t.getUTCDay(), dom = t.getUTCDate(), mo = t.getUTCMonth(), y = t.getUTCFullYear();
    let hit = false;
    if (freq === 'DAILY') hit = (n - sN) % iv === 0 && (!byday.length || byday.some(b => b.wd === wd));
    else if (freq === 'WEEKLY') hit = weekOf(n) % iv === 0 && (byday.length ? byday.some(b => b.wd === wd) : wd === sWd);
    else if (freq === 'MONTHLY') {
      const months = (y - s.getUTCFullYear()) * 12 + mo - s.getUTCMonth();
      if (months % iv === 0) {
        if (bymd.length) { const last = new Date(Date.UTC(y, mo + 1, 0)).getUTCDate(); hit = bymd.some(x => x > 0 ? x === dom : last + x + 1 === dom); }
        else if (byday.length) { const last = new Date(Date.UTC(y, mo + 1, 0)).getUTCDate(); hit = byday.some(b => b.wd === wd && (!b.n || (b.n > 0 ? Math.ceil(dom / 7) === b.n : Math.ceil((last - dom + 1) / 7) === -b.n))); }
        else hit = dom === s.getUTCDate();
      }
    } else if (freq === 'YEARLY') hit = (y - s.getUTCFullYear()) % iv === 0 && mo === s.getUTCMonth() && dom === s.getUTCDate();
    else { if (n === sN) out.push(day); break; }
    if (!hit) continue;
    seen++; out.push(day);
    if (count && seen >= count) break;
  }
  return out;
}

// Events between `from` and `to` (YYYY-MM-DD, inclusive) as the person sees them in `tz`
export function eventsBetween(text, from, to, tz = 'Asia/Kolkata') {
  if (!validTz(tz)) tz = 'Asia/Kolkata';
  const evs = parseEvents(text);
  const moved = new Set(); // uid|original start that has its own override event
  for (const e of evs) if (e.recur) moved.add(e.uid + '|' + e.recur.v.slice(0, 8));
  const out = [];
  for (const e of evs) {
    if (e.status === 'CANCELLED') continue;
    const sp = parts(e.start.v); if (!sp) continue;
    const ezone = sp.z ? null : (e.start.tz && validTz(e.start.tz) ? e.start.tz : tz);
    const startDay = ymd(sp.y, sp.mo, sp.d);
    let durMs = 0, durDays = 1;
    const ep = e.end && parts(e.end.v);
    if (ep) { if (e.start.date) durDays = Math.max(1, dayNum(ymd(ep.y, ep.mo, ep.d)) - dayNum(startDay)); else durMs = Math.max(0, wallToUtc(ep.y, ep.mo, ep.d, ep.h, ep.mi, ep.z ? null : (e.end.tz && validTz(e.end.tz) ? e.end.tz : ezone)) - wallToUtc(sp.y, sp.mo, sp.d, sp.h, sp.mi, sp.z ? null : ezone)); }
    // Look a day either side in the event's zone, then keep what lands in the window locally
    const days = e.rrule && !e.recur ? occurrences(startDay, e.rrule, addDays(to, 1)).filter(d => d >= addDays(from, -1)) : [startDay];
    const ex = new Set(e.exdates.map(x => x.v.slice(0, 8)));
    for (const d of days) {
      const key8 = d.replace(/-/g, '');
      if (e.rrule && !e.recur && (ex.has(key8) || moved.has(e.uid + '|' + key8))) continue;
      let day, time = null, end = null;
      if (e.start.date) day = d;
      else {
        const [y, mo, dd] = d.split('-').map(Number);
        const ms = wallToUtc(y, mo, dd, sp.h, sp.mi, sp.z ? null : ezone);
        const L = local(ms, tz); day = L.day; time = L.time;
        if (durMs) end = local(ms + durMs, tz).time;
      }
      if (day < from || day > to) continue;
      out.push({ key: e.uid + '|' + day, uid: e.uid, title: e.title || '(No title)', day, time, end, allDay: !!e.start.date, days: e.start.date ? durDays : 1, location: e.location || '', free: e.transp === 'TRANSPARENT' });
    }
  }
  return out.sort((a, b) => (a.day + (a.time || '')).localeCompare(b.day + (b.time || '')));
}

// Only private calendar addresses from the big providers, over https
export function cleanCalUrl(raw) {
  let u = String(raw || '').trim().replace(/^webcals?:\/\//i, 'https://');
  try { u = new URL(u); } catch { return null; }
  if (u.protocol !== 'https:') return null;
  const ok = /^(calendar\.google\.com|outlook\.office365\.com|outlook\.live\.com|outlook\.office\.com|p\d+-caldav\.icloud\.com|p\d+-calendars\.icloud\.com)$/i.test(u.hostname);
  return ok ? u.toString() : null;
}
