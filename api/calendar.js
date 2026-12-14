import { db } from '../lib/db.js';
import { fromRow, cur, okDate } from '../public/chain.js';

// A private calendar feed (iCalendar) for Google Calendar, Apple Calendar or Outlook to subscribe to.
// It lists your dated tasks and follow-up days as all-day events. The secret in the link is the only key,
// so anyone with the link can read the titles: the app lets you make a new link, which kills the old one.
const esc = s => String(s || '').replace(/\\/g, '\\\\').replace(/;/g, '\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
const ymd = d => d.replace(/-/g, '');
const next = d => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + 1); return x.toISOString().slice(0, 10).replace(/-/g, ''); };
const fold = l => l.length <= 74 ? l : l.match(/.{1,74}/g).join('\r\n ');

export async function GET(request) {
  const t = new URL(request.url).searchParams.get('t') || '';
  if (!/^[a-f0-9]{32,64}$/.test(t)) return new Response('Not found', { status: 404 });
  const { data: p } = await db().from('profiles').select('id').eq('cal_token', t).maybeSingle();
  if (!p) return new Response('Not found', { status: 404 });
  const { data: rows } = await db().from('tasks').select('*').eq('assignee_id', p.id).eq('done', false);
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  const ev = [];
  for (const task of (rows || []).map(fromRow)) {
    const c = cur(task);
    if (okDate(task.deadline)) ev.push({ uid: task.id + '-due', day: task.deadline, title: task.title, desc: c ? 'Next step: ' + c.text : '' });
    if (c?.kind === 'wait' && okDate(c.followUp)) ev.push({ uid: task.id + '-fu-' + c.id, day: c.followUp, title: 'Follow up: ' + task.title, desc: c.text });
  }
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Chain Tracker//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'X-WR-CALNAME:Chain Tracker', 'REFRESH-INTERVAL;VALUE=DURATION:PT1H', 'X-PUBLISHED-TTL:PT1H'];
  for (const e of ev) lines.push('BEGIN:VEVENT', 'UID:' + e.uid + '@chain-tracker', 'DTSTAMP:' + stamp, 'DTSTART;VALUE=DATE:' + ymd(e.day), 'DTEND;VALUE=DATE:' + next(e.day), 'SUMMARY:' + esc(e.title), ...(e.desc ? ['DESCRIPTION:' + esc(e.desc)] : []), 'TRANSP:TRANSPARENT', 'END:VEVENT');
  lines.push('END:VCALENDAR');
  return new Response(lines.map(fold).join('\r\n') + '\r\n', { headers: { 'content-type': 'text/calendar; charset=utf-8', 'cache-control': 'private, max-age=300' } });
}
