// Shared chain logic: used by the web app and by the WhatsApp bot on the server.
// A task is a chain of steps. The current step is the first one not done.

export const pad = n => String(n).padStart(2, '0');
export const ds = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
export const pd = s => { const [y, m, d] = String(s).split('-').map(Number); return new Date(y, m - 1, d); };
export const okDate = s => typeof s === 'string' && /^\d{4}-\d\d-\d\d$/.test(s);
export const addDays = (s, n) => { const d = pd(s); d.setDate(d.getDate() + n); return ds(d); };
export const diff = (a, b) => Math.round((pd(a) - pd(b)) / 864e5);
export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
export const now = () => Date.now();
export const daysSince = ts => Math.floor((now() - (ts || now())) / 864e5);

// Today's date as YYYY-MM-DD in a time zone (the server runs in UTC, people do not)
export function todayIn(tz) {
  try {
    const p = new Intl.DateTimeFormat('en-CA', { timeZone: tz || undefined, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    if (okDate(p)) return p;
  } catch {}
  return ds(new Date());
}

export function normStep(s) {
  return {
    id: String(s?.id || uid()),
    text: String(s?.text || 'Untitled step').slice(0, 300),
    kind: s?.kind === 'wait' ? 'wait' : 'do',
    followUp: okDate(s?.followUp) ? s.followUp : null,
    started: okDate(s?.started) ? s.started : null,
    done: !!s?.done,
    doneAt: Number(s?.doneAt) || null,
    nudges: Number(s?.nudges) || 0,
    at: okDate(s?.at) ? s.at : null, // the day this step is planned for (optional)
    after: s?.after ? String(s.after).slice(0, 40) : null, // id of a step that must be done first (optional)
    who: s?.who ? String(s.who).slice(0, 60) : null, // who is responsible for this step: a family member's id or any name ("Agent"); empty = whoever does the task
  };
}

// A step can start once the step it waits for ("after") is done
export const ready = (t, s) => { if (!s.after) return true; const p = (t.steps || []).find(x => x.id === s.after); return !p || p.done; };
// The current step: the first open step that can start and isn't planned for a later day;
// else the first that can start; else the first open one
export const cur = (t, T) => {
  const open = (t.steps || []).filter(s => !s.done); if (!open.length) return undefined;
  const d = T || ds(new Date());
  return open.find(s => ready(t, s) && (!s.at || s.at <= d)) || open.find(s => ready(t, s)) || open[0];
};
export const snoozed = (t, T) => t.snoozeUntil && t.snoozeUntil > T;

// When a step becomes current, start its clock. Waits get a follow-up in 3 days.
export function enter(s, T) {
  if (!s) return;
  s.started = s.started || T;
  if (s.kind === 'wait' && !s.followUp) s.followUp = addDays(T, 3);
}

export function log(t, text, by) {
  t.log = t.log || [];
  t.log.push({ ts: now(), text, by: by || null });
  if (t.log.length > 30) t.log = t.log.slice(-30);
}

// Three kinds of timing: Today (urgent, priority 2), On a date (deadline), Anytime (neither)
export const whenOf = t => t.priority === 2 ? 'today' : t.deadline ? 'date' : 'anytime';

// Today holds what must happen today: urgent tasks, anything due today or overdue,
// waits whose follow-up day has come, and chains waiting for a "what's next?" answer.
// Anytime tasks stay in their list until you pull one in.
export function inToday(t, T) {
  if (t.done) return false;
  const c = cur(t);
  const due = !!(t.deadline && t.deadline <= T);
  if (snoozed(t, T)) return due;
  if (!c) return true;
  if (c.at && c.at > T) return due;
  if (c.at && c.at <= T) return true;
  if (c.kind === 'wait') return (c.followUp || T) <= T || due;
  return t.priority === 2 || due;
}

export function score(t, T) {
  const c = cur(t);
  let s = c ? (c.kind === 'wait' ? 60 + Math.max(0, diff(T, c.followUp || T)) * 6 : 30) : 45;
  if (t.deadline) {
    const d = diff(t.deadline, T);
    s += d < 0 ? 100 - d * 5 : d === 0 ? 90 : d === 1 ? 70 : d <= 3 ? 50 : d <= 7 ? 25 : 5;
  }
  s += (t.priority || 0) * 30;
  s += Math.min(daysSince(t.touched), 10) * 1.5;
  return s;
}

// Step actions, shared so the bot and the app behave the same way
export function completeStep(t, T, by, verb) {
  const s = cur(t);
  if (!s) return null;
  s.done = true; s.doneAt = now();
  log(t, (verb || (s.kind === 'wait' ? 'Reply received' : 'Done')) + ': ' + s.text, by);
  t.snoozeUntil = null;
  enter(cur(t), T);
  return s;
}

export function addStep(t, T, text, kind, by, followUp) {
  const s = normStep({ text, kind });
  if (okDate(followUp)) s.followUp = followUp;
  const had = cur(t);
  t.steps.push(s);
  if (!had) { enter(s, T); t.done = false; t.doneAt = null; }
  log(t, 'Added step: ' + s.text, by);
  return s;
}

export function finishTask(t, by) {
  for (const s of t.steps) if (!s.done) { s.done = true; s.doneAt = now(); }
  t.done = true; t.doneAt = now();
  log(t, 'Completed', by);
}

export function followedUp(t, T, by) {
  const c = cur(t);
  if (!c) return;
  c.nudges++; c.followUp = addDays(T, 3);
  log(t, 'Followed up on: ' + c.text, by);
}

// Quick add: "Renew insurance by dec 20 !" or "Passport: book slot > gather docs > wait for police check"
const MON = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const WD = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
export function parseDate(x, T) {
  x = x.toLowerCase().trim().replace(/[.,]$/, '');
  if (/^(today|tonight)$/.test(x)) return T;
  if (/^(tomorrow|tmr|tmrw)$/.test(x)) return addDays(T, 1);
  if (x === 'next week') return addDays(T, 7);
  if (/^(end of (the )?month|eom)$/.test(x)) { const d = pd(T); return ds(new Date(d.getFullYear(), d.getMonth() + 1, 0)); }
  let m = x.match(/^in (\d+) (day|days|week|weeks)$/);
  if (m) return addDays(T, +m[1] * (m[2][0] === 'w' ? 7 : 1));
  m = x.match(/^(?:next )?(sun|mon|tue|wed|thu|fri|sat)[a-z]*$/);
  if (m) { const w = WD.indexOf(m[1]), d = (w - pd(T).getDay() + 7) % 7 || 7; return addDays(T, d); }
  if (okDate(x)) return x;
  m = x.match(/^([a-z]{3})[a-z]* (\d{1,2})(st|nd|rd|th)?$/) || x.match(/^(\d{1,2})(st|nd|rd|th)? ([a-z]{3})[a-z]*$/);
  if (m) {
    let mo, da;
    if (isNaN(m[1])) { mo = MON.indexOf(m[1]); da = +m[2]; } else { mo = MON.indexOf(m[3]); da = +m[1]; }
    if (mo < 0 || da < 1 || da > 31) return null;
    const y = pd(T).getFullYear();
    let s = ds(new Date(y, mo, da));
    if (s < T) s = ds(new Date(y + 1, mo, da));
    return s;
  }
  return null;
}

export function parseQuick(raw, T) {
  let s = ' ' + raw.trim() + ' ', pr = 0;
  s = s.replace(/\s(!{1,2})(?=\s)/g, () => { pr = 2; return ' '; }); // "!" = needs doing today
  let dl = null;
  const u = s.match(/\s(today|tonight|asap|urgent|urgently|right away)\s*$/i);
  if (u) { pr = 2; s = s.slice(0, u.index) + ' '; }
  const m = s.match(/\s(?:by|due|before|on)\s+([^>:]+?)\s*$/i) || s.match(/\s(tomorrow|tmrw|tmr|next week)\s*$/i);
  if (m) { const d = parseDate(m[1], T); if (d) { dl = d; s = s.slice(0, m.index); } }
  s = s.trim();
  let title = s, steps = [];
  if (s.includes('>')) {
    let body = s;
    const ci = s.indexOf(':');
    if (ci > 0 && ci < s.indexOf('>')) { title = s.slice(0, ci).trim(); body = s.slice(ci + 1); }
    const parts = body.split('>').map(x => x.trim()).filter(Boolean);
    if (ci < 0 || ci > s.indexOf('>')) title = parts[0] || s;
    steps = parts.map(p => normStep({ text: p[0].toUpperCase() + p.slice(1), kind: /^(wait|await|hear back|until)/i.test(p) ? 'wait' : 'do' }));
  }
  if (!steps.length) steps = [normStep({ text: title })];
  return { title, priority: pr, deadline: dl, steps };
}

// Database row <-> task object
export function fromRow(r) {
  return {
    id: r.id,
    from: r.owner_id,
    to: r.assignee_id,
    title: r.title || 'Untitled',
    notes: r.notes || '',
    deadline: okDate(r.deadline) ? r.deadline : null,
    priority: [0, 1, 2].includes(r.priority) ? r.priority : 0,
    snoozeUntil: okDate(r.snooze_until) ? r.snooze_until : null,
    done: !!r.done,
    doneAt: r.done_at ? Date.parse(r.done_at) : null,
    steps: Array.isArray(r.steps) ? r.steps.map(normStep) : [],
    log: Array.isArray(r.log) ? r.log : [],
    amount: r.amount || '',
    src: r.src || null,
    nudgedAt: r.nudged_at ? Date.parse(r.nudged_at) : null,
    nudgedBy: r.nudged_by || null,
    example: !!r.example,
    area: r.area || null,
    remind: r.remind && typeof r.remind === 'object' ? r.remind : null,
    remindSent: Array.isArray(r.remind_sent) ? r.remind_sent : [],
    created: r.created_at ? Date.parse(r.created_at) : now(),
    touched: r.updated_at ? Date.parse(r.updated_at) : now(),
  };
}

export function toRow(t) {
  const iso = ms => (ms ? new Date(ms).toISOString() : null);
  return {
    id: t.id,
    owner_id: t.from,
    assignee_id: t.to,
    title: String(t.title || 'Untitled').slice(0, 200),
    notes: String(t.notes || '').slice(0, 4000),
    deadline: t.deadline || null,
    priority: t.priority || 0,
    snooze_until: t.snoozeUntil || null,
    done: !!t.done,
    done_at: iso(t.doneAt),
    steps: (t.steps || []).slice(0, 60),
    log: (t.log || []).slice(-30),
    amount: String(t.amount || '').slice(0, 60),
    src: t.src || null,
    nudged_at: iso(t.nudgedAt),
    nudged_by: t.nudgedBy || null,
    example: !!t.example,
    area: t.area ? String(t.area).slice(0, 30) : null,
    remind: t.remind || null,
  };
}

export function newTask({ title, from, to, deadline = null, priority = 0, steps, notes = '', amount = '', src = null }, T, by) {
  const t = {
    id: (globalThis.crypto?.randomUUID?.() || uid()),
    from, to, title: String(title).slice(0, 200), notes, deadline: okDate(deadline) ? deadline : null,
    priority: [0, 1, 2].includes(priority) ? priority : 0, snoozeUntil: null, done: false, doneAt: null,
    steps: (steps && steps.length ? steps : [{ text: title }]).map(normStep), log: [], amount, src,
    nudgedAt: null, nudgedBy: null, example: false, created: now(), touched: now(),
  };
  enter(cur(t), T);
  log(t, from === to ? 'Created' : 'Asked to do this', by);
  return t;
}
