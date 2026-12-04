import { db } from './db.js';
import { fromRow, toRow, cur, inToday, score, todayIn, diff } from '../public/chain.js';

export async function openTasksFor(userId) {
  const { data, error } = await db().from('tasks').select('*').or(`assignee_id.eq.${userId},owner_id.eq.${userId}`).eq('done', false).order('updated_at', { ascending: false }).limit(80);
  if (error) throw error;
  return data.map(fromRow);
}

export async function saveTask(t, isNew) {
  const row = toRow(t);
  const r = isNew ? await db().from('tasks').insert(row) : await db().from('tasks').update(row).eq('id', t.id);
  if (r.error) throw r.error;
}

export async function familyOf(userId) {
  const { data: mine } = await db().from('family_members').select('family_id').eq('user_id', userId);
  const fids = (mine || []).map(x => x.family_id);
  if (!fids.length) return [];
  const { data: fm } = await db().from('family_members').select('user_id').in('family_id', fids);
  const ids = [...new Set(fm.map(x => x.user_id))].filter(i => i !== userId);
  if (!ids.length) return [];
  const { data: ps } = await db().from('profiles').select('id,name,phone').in('id', ids);
  return ps || [];
}

// The Today list, most pressing first (same rules as the app)
export function todayList(tasks, userId, T) {
  return tasks.filter(t => t.to === userId && inToday(t, T)).sort((a, b) => score(b, T) - score(a, T));
}

// A compact, readable description of a task for Claude
export function describe(t, userId, names, T) {
  const c = cur(t);
  const done = t.steps.filter(s => s.done).map(s => s.text);
  return {
    id: t.id,
    title: t.title,
    who: t.to === userId ? (t.from === userId ? 'mine' : 'asked of me by ' + (names[t.from] || 'family')) : 'I asked ' + (names[t.to] || 'family'),
    current_step: c ? c.text : null,
    current_step_type: c ? (c.kind === 'wait' ? 'waiting on someone' : 'to do') : 'needs a next step',
    follow_up: c?.kind === 'wait' ? c.followUp : null,
    deadline: t.deadline,
    days_to_deadline: t.deadline ? diff(t.deadline, T) : null,
    priority: ['normal', 'important', 'urgent'][t.priority],
    snoozed_until: t.snoozeUntil,
    steps_done: done.slice(-4),
    steps_done_count: done.length,
    later_steps: c ? t.steps.slice(t.steps.indexOf(c) + 1).map(s => s.text) : [],
  };
}

export { todayIn };
