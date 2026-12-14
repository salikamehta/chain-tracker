import { db, userFrom, json } from '../lib/db.js';
import { mailReady } from '../lib/mail.js';
import { sendOne, emailFor } from '../lib/remind.js';
import { fromRow, okDate } from '../public/chain.js';

// Save who to remind about a task, and send them a calendar invite now if asked.
// POST {id, remind: {name, email, member, time, before, morning, note}, invite: bool} or {id, remind: null}
export async function POST(request) {
  const user = await userFrom(request);
  if (!user) return json({ error: 'Please sign in again' }, 401);
  const body = await request.json().catch(() => ({}));
  const { data: row } = await db().from('tasks').select('*').eq('id', String(body.id || '')).eq('owner_id', user.id).maybeSingle();
  if (!row) return json({ error: 'Task not found' }, 404);
  if (!body.remind) { await db().from('tasks').update({ remind: null, remind_sent: [] }).eq('id', row.id); return json({ ok: true }); }
  const x = body.remind, r = {
    name: String(x.name || '').trim().slice(0, 60), email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(x.email || '').trim()) ? String(x.email).trim().slice(0, 120) : null,
    phone: /^\d{8,15}$/.test(String(x.phone || '')) ? String(x.phone) : null,
    member: typeof x.member === 'string' && /^[0-9a-f-]{36}$/.test(x.member) ? x.member : null,
    time: /^\d\d:\d\d$/.test(x.time || '') ? x.time : null, before: !!x.before, morning: !!x.morning, note: String(x.note || '').slice(0, 300), invited: row.remind?.invited || null, waSent: Array.isArray(row.remind?.waSent) ? row.remind.waSent.slice(-10) : [],
  };
  // A member must share a group with you
  if (r.member) { const { data: ok } = await db().rpc('shares_family', { a: user.id, b: r.member }); if (!ok) r.member = null; }
  if (!r.email && !r.member && !r.phone) return json({ error: 'Add their email or WhatsApp number' }, 400);
  const t = fromRow(row);
  if (!okDate(t.deadline)) return json({ error: 'Give the task a date first' }, 400);
  let emailed = false, warn = null;
  if (body.invite && (r.email || r.member)) {
    if (!mailReady()) warn = 'Saved. Emails start once email is set up in Settings.';
    else try {
      const { data: p } = await db().from('profiles').select('name,tz').eq('id', user.id).maybeSingle();
      await sendOne('invite', t, r, { ...(p || {}), email: user.email }); emailed = true; r.invited = new Date().toISOString();
    } catch (e) { warn = 'Saved, but the invite did not send: ' + e.message; }
  }
  await db().from('tasks').update({ remind: r }).eq('id', row.id);
  return json({ ok: true, emailed, warn, to: r.email || (r.member ? 'their Waffle email' : null), mail: mailReady() });
}
