import { db } from '../../lib/db.js';
import { sendText, sendTemplate } from '../../lib/whatsapp.js';
import { openTasksFor, todayList, todayIn } from '../../lib/tasks.js';
import { cur, diff } from '../../public/chain.js';
import { sendDueReminders } from '../../lib/remind.js';

// Runs every morning (see vercel.json). Sends each linked person their top tasks on WhatsApp.
export async function GET(request) {
  if (process.env.CRON_SECRET && request.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`) return new Response('Unauthorized', { status: 401 });
  const { data: people } = process.env.WHATSAPP_TOKEN ? await db().from('profiles').select('id,name,phone,tz,brief').not('phone', 'is', null).eq('brief', true) : { data: [] };
  let sent = 0;
  for (const p of people || []) {
    try {
      const T = todayIn(p.tz);
      const list = todayList(await openTasksFor(p.id), p.id, T);
      if (!list.length) continue;
      const items = list.slice(0, 3).map((t, i) => {
        const c = cur(t), d = t.deadline ? diff(t.deadline, T) : null;
        const due = d === null ? '' : d < 0 ? ' (overdue)' : d === 0 ? ' (due today)' : d === 1 ? ' (due tomorrow)' : '';
        return `${i + 1}) ${t.title}${c && c.text !== t.title ? ': ' + (c.kind === 'wait' ? 'follow up on ' : '') + c.text : ''}${due}`;
      });
      const more = list.length > 3 ? ` +${list.length - 3} more.` : '';
      const line = `${list.length} thing${list.length > 1 ? 's' : ''} today. ${items.join('  ')}${more}`;
      const tpl = process.env.WHATSAPP_BRIEF_TEMPLATE;
      // Templates can't contain line breaks in variables, so the template version is one line.
      const ok = tpl ? await sendTemplate(p.phone, tpl, [line.slice(0, 900)])
        : await sendText(p.phone, `Good morning${p.name ? ', ' + p.name : ''} ☀️\n${list.length} thing${list.length > 1 ? 's' : ''} need you today:\n${items.join('\n')}${more ? '\n' + more.trim() : ''}\n\nReply here with updates.`);
      if (ok) sent++;
    } catch (e) { console.error('brief failed for', p.id, e); }
  }
  let reminders = null; try { reminders = await sendDueReminders(); } catch (e) { console.error('reminders failed', e); }
  return new Response(JSON.stringify({ sent, reminders }), { headers: { 'content-type': 'application/json' } });
}
