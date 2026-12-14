import { db } from './db.js';
import { sendMail, mailReady } from './mail.js';
import { fromRow, todayIn, okDate } from '../public/chain.js';

// Reminders to another person about a dated task: a calendar invite when set up, then an email the day before
// and/or the morning of. Runs from the 8 AM cron.
const addDays = (d, n) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const esc = s => String(s || '').replace(/\\/g, '\\\\').replace(/;/g, '\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
const html = s => String(s || '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// Wall time in a zone -> UTC "YYYYMMDDTHHMMSSZ"
function utcStamp(day, time, tz) {
  const [y, m, d] = day.split('-').map(Number), [h, mi] = time.split(':').map(Number);
  const guess = Date.UTC(y, m - 1, d, h, mi);
  const off = ms => { const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(new Date(ms)).map(x => [x.type, x.value])); return Date.UTC(+p.year, p.month - 1, +p.day, +p.hour, +p.minute) - Math.floor(ms / 60000) * 60000; };
  const ms = guess - off(guess - off(guess));
  return new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
}

export function inviteIcs(t, r, organizer, tz) {
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Waffle//EN', 'METHOD:REQUEST', 'BEGIN:VEVENT', 'UID:' + t.id + '-remind@waffle', 'DTSTAMP:' + stamp, 'SEQUENCE:' + Math.floor(Date.now() / 1000)];
  if (r.time && /^\d\d:\d\d$/.test(r.time)) {
    const s = utcStamp(t.deadline, r.time, tz), ms = Date.parse(s.replace(/(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z/, '$1-$2-$3T$4:$5:$6Z'));
    lines.push('DTSTART:' + s, 'DTEND:' + new Date(ms + 3600e3).toISOString().replace(/[-:]/g, '').replace(/\.\d+/, ''));
  } else lines.push('DTSTART;VALUE=DATE:' + t.deadline.replace(/-/g, ''), 'DTEND;VALUE=DATE:' + addDays(t.deadline, 1).replace(/-/g, ''));
  lines.push('SUMMARY:' + esc(t.title), 'DESCRIPTION:' + esc((t.notes || '').replace(/\nFrom your calendar$/, '')), 'ORGANIZER;CN=' + esc(organizer.name || 'Waffle') + ':mailto:' + organizer.email, 'ATTENDEE;CN=' + esc(r.name || r.email) + ';RSVP=TRUE;PARTSTAT=NEEDS-ACTION;ROLE=REQ-PARTICIPANT:mailto:' + r.email,
    'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:' + esc(t.title), 'TRIGGER:-PT1H', 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR');
  return lines.join('\r\n') + '\r\n';
}

const prettyDay = (d, tz) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
const prettyTime = t => { if (!t) return ''; const [h, m] = t.split(':').map(Number); return ' at ' + ((h % 12) || 12) + (m ? ':' + String(m).padStart(2, '0') : '') + (h < 12 ? ' am' : ' pm'); };

function body(kind, t, r, from) {
  const when = prettyDay(t.deadline) + prettyTime(r.time);
  const hi = 'Hi' + (r.name ? ' ' + r.name.split(' ')[0] : '') + ',';
  const line = kind === 'invite' ? `${from} added this to your calendar: ${t.title}, ${when}.`
    : kind === 'before' ? `A reminder from ${from}: ${t.title} is tomorrow, ${when}.` : `A reminder from ${from}: ${t.title} is today${prettyTime(r.time)}.`;
  const note = r.note ? '\n\n' + r.note : '';
  return {
    subject: kind === 'invite' ? `${t.title}, ${when}` : kind === 'before' ? `Tomorrow: ${t.title}` : `Today: ${t.title}`,
    text: `${hi}\n\n${line}${note}\n\nSent by Waffle for ${from}. Reply to this email to reach them.`,
    html: `<p>${html(hi)}</p><p style="font-size:16px"><b>${html(line)}</b></p>${r.note ? '<p>' + html(r.note) + '</p>' : ''}<p style="color:#8a7a66;font-size:13px">Sent by Waffle for ${html(from)}. Reply to this email to reach them.</p>`,
  };
}

// Fill in a group member's email from their sign-in
export async function emailFor(r) {
  if (r.email) return r.email;
  if (!r.member) return null;
  const { data } = await db().auth.admin.getUserById(r.member);
  return data?.user?.email || null;
}

export async function sendOne(kind, t, r, owner) {
  const email = await emailFor(r); if (!email) throw new Error('No email address for ' + (r.name || 'them'));
  const from = owner.name || 'A friend', b = body(kind, t, r, from);
  const ownerEmail = owner.email || null;
  await sendMail({ to: email, subject: b.subject, text: b.text, html: b.html, replyTo: ownerEmail || undefined, fromName: from + ' via Waffle',
    ics: kind === 'invite' ? inviteIcs(t, { ...r, email }, { name: from, email: process.env.GMAIL_USER }, owner.tz || 'Asia/Kolkata') : undefined });
}

// Called each morning: sends the day-before and morning-of reminders that are due
export async function sendDueReminders() {
  if (!mailReady()) return { sent: 0, skipped: 'email not set up' };
  const { data: rows } = await db().from('tasks').select('*').eq('done', false).not('remind', 'is', null).not('deadline', 'is', null);
  let sent = 0;
  const owners = new Map();
  for (const row of rows || []) {
    const t = fromRow(row), r = t.remind; if (!r || !okDate(t.deadline) || (!r.email && !r.member)) continue;
    if (!owners.has(row.owner_id)) { const { data: p } = await db().from('profiles').select('name,tz').eq('id', row.owner_id).maybeSingle(); const { data: u } = await db().auth.admin.getUserById(row.owner_id); owners.set(row.owner_id, { ...(p || {}), email: u?.user?.email }); }
    const o = owners.get(row.owner_id), T = todayIn(o.tz || 'Asia/Kolkata'), done = new Set(t.remindSent);
    const due = [];
    if (r.before && t.deadline === addDays(T, 1)) due.push('before');
    if (r.morning && t.deadline === T) due.push('morning');
    for (const k of due) {
      const key = t.deadline + ':' + k; if (done.has(key)) continue;
      try { await sendOne(k, t, r, o); done.add(key); sent++; } catch (e) { console.error('reminder failed', t.id, e.message); }
    }
    if (done.size !== t.remindSent.length) await db().from('tasks').update({ remind_sent: [...done].slice(-20) }).eq('id', t.id);
  }
  return { sent };
}
