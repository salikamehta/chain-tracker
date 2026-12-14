import { db, userFrom, json } from '../lib/db.js';
import { eventsBetween, cleanCalUrl } from '../lib/ics.js';
import { newTask, toRow, fromRow, todayIn, okDate } from '../public/chain.js';

// Meetings from your own Google (or Outlook/Apple) calendar become dated tasks in Waffle.
// It reads the calendar's private iCal address, which you paste once. No Google sign-in, so no Google app review.
// Actions: link {url}, unlink, auto {on}, preview, add {keys}, sync (adds everything new; the app calls it now and then)
const DAYS = 7;
const addDays = (d, n) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };

async function fetchCal(url) {
  const r = await fetch(url, { redirect: 'follow', headers: { accept: 'text/calendar' }, signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(r.status === 404 || r.status === 403 ? 'That calendar link no longer works. Paste a fresh one.' : 'Your calendar did not answer (' + r.status + ')');
  const text = await r.text();
  if (!/BEGIN:VCALENDAR/.test(text.slice(0, 2000))) throw new Error('That link is not a calendar address. Use the “Secret address in iCal format”.');
  return text;
}

async function upcoming(p) {
  const tz = p.tz || 'Asia/Kolkata', T = todayIn(tz);
  const evs = eventsBetween(await fetchCal(p.gcal_url), T, addDays(T, DAYS), tz);
  const seen = new Set(p.gcal_seen || []);
  return { T, tz, fresh: evs.filter(e => !seen.has(e.key)), all: evs };
}

function taskFor(e, uid, T) {
  const when = e.allDay ? (e.days > 1 ? 'All day, ' + e.days + ' days' : 'All day') : e.time + (e.end ? '–' + e.end : '');
  const t = newTask({ title: e.title.slice(0, 160), from: uid, to: uid, deadline: e.day, notes: [when, e.location].filter(Boolean).join(' · ') + '\nFrom your calendar', src: 'gcal:' + e.key.slice(0, 180) }, T, uid);
  t.area = null;
  return t;
}

async function addEvents(p, list, T) {
  const rows = list.map(e => toRow(taskFor(e, p.id, T)));
  if (rows.length) { const { error } = await db().from('tasks').insert(rows); if (error) throw error; }
}

async function markSeen(p, keys) {
  const seen = [...new Set([...(p.gcal_seen || []), ...keys])].slice(-600);
  await db().from('profiles').update({ gcal_seen: seen, gcal_synced: new Date().toISOString() }).eq('id', p.id);
}

// Meetings that have passed and were never touched (no steps ticked or added) are removed, so they don't pile up as overdue
async function tidy(p, T) {
  const { data } = await db().from('tasks').select('*').eq('owner_id', p.id).eq('done', false).like('src', 'gcal:%').lt('deadline', T);
  const stale = (data || []).map(fromRow).filter(t => okDate(t.deadline) && t.steps.length <= 1 && !t.steps.some(s => s.done)).map(t => t.id);
  if (stale.length) await db().from('tasks').delete().in('id', stale);
  return stale.length;
}

export async function POST(request) {
  const user = await userFrom(request);
  if (!user) return json({ error: 'Please sign in again' }, 401);
  const body = await request.json().catch(() => ({}));
  const { data: p } = await db().from('profiles').select('id,tz,gcal_url,gcal_auto,gcal_seen').eq('id', user.id).maybeSingle();
  if (!p) return json({ error: 'No profile' }, 404);
  try {
    switch (body.action) {
      case 'link': {
        const url = cleanCalUrl(body.url);
        if (!url) return json({ error: 'Paste the “Secret address in iCal format” from Google Calendar settings. It starts with https://calendar.google.com/calendar/ical/' }, 400);
        p.gcal_url = url;
        const { all, T } = await upcoming(p); // proves the link works before saving it
        await db().from('profiles').update({ gcal_url: url, gcal_auto: true }).eq('id', p.id);
        // First time: bring in the coming week straight away
        p.gcal_seen = []; await addEvents(p, all, T); await markSeen(p, all.map(e => e.key));
        return json({ ok: true, added: all.length });
      }
      case 'unlink':
        await db().from('profiles').update({ gcal_url: null, gcal_seen: [], gcal_synced: null }).eq('id', p.id);
        return json({ ok: true });
      case 'auto':
        await db().from('profiles').update({ gcal_auto: !!body.on }).eq('id', p.id);
        return json({ ok: true });
    }
    if (!p.gcal_url) return json({ error: 'Link your calendar first' }, 400);
    const { fresh, T } = await upcoming(p);
    if (body.action === 'preview') return json({ items: fresh.map(e => ({ key: e.key, title: e.title, day: e.day, time: e.time, end: e.end, allDay: e.allDay })) });
    if (body.action === 'add') {
      const keys = new Set((body.keys || []).map(String)), pick = fresh.filter(e => keys.has(e.key));
      await addEvents(p, pick, T); await markSeen(p, fresh.map(e => e.key));
      return json({ ok: true, added: pick.length });
    }
    if (body.action === 'sync') {
      const removed = await tidy(p, T);
      if (!p.gcal_auto) { await markSeen(p, []); return json({ ok: true, added: 0, removed, waiting: fresh.length }); }
      await addEvents(p, fresh, T); await markSeen(p, fresh.map(e => e.key));
      return json({ ok: true, added: fresh.length, removed });
    }
    return json({ error: 'Unknown action' }, 400);
  } catch (e) {
    console.error(e);
    return json({ error: e.name === 'TimeoutError' ? 'Your calendar took too long to answer. Try again.' : e.message || 'Could not read your calendar' }, 502);
  }
}
