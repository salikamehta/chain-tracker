import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import {
  ds, pd, okDate, addDays, diff, now, daysSince, normStep, cur, snoozed as snz, enter as enter0, log as log0,
  inToday as inToday0, score as score0, parseQuick, fromRow, toRow, newTask,
} from './chain.js';

const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const today = () => ds(new Date());
const clone = o => JSON.parse(JSON.stringify(o));
const fmt = s => { if (!okDate(s)) return ''; const n = diff(s, today()); if (n === 0) return 'today'; if (n === 1) return 'tomorrow'; if (n === -1) return 'yesterday'; const d = pd(s); if (n > 1 && n < 7) return d.toLocaleDateString(undefined, { weekday: 'long' }); return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }); };
const ago = n => n <= 0 ? 'today' : n === 1 ? '1 day' : n + ' days';
const snoozed = t => snz(t, today());
const enter = s => enter0(s, today());
const inToday = t => inToday0(t, today());
const score = t => score0(t, today());
const log = (t, text) => log0(t, text, me);

let sb, cfg, me = null, session = null, profile = null;
let tasks = new Map(), saved = new Set(), families = [], people = new Map();
let expanded = new Set(), openId = null, menuId = null, undo = null, delArm = false, mode = 'loading';
const VIEWS = { today: 'Today', waiting: 'Waiting', upcoming: 'Upcoming', family: 'Family', all: 'All', done: 'Done' };
let view = VIEWS[location.hash.slice(1)] ? location.hash.slice(1) : 'today';
let curPlan = (() => { try { const p = JSON.parse(localStorage.getItem('chains.plan') || 'null'); return p && p.date === today() ? p : null; } catch { return null; } })();

/* ---------- people ---------- */
const mine = t => t.to === me;
const asked = t => t.from === me && t.to !== me;
const others = () => [...people.keys()].filter(i => i !== me);
const nameOf = id => !id ? 'Someone' : id === me ? 'You' : (people.get(id) || 'Someone');
const active = () => [...tasks.values()].filter(t => !t.done && mine(t));

function reasons(t) {
  const T = today(), c = cur(t), r = [];
  if (t.deadline) { const d = diff(t.deadline, T); if (d < 0) r.push(['hot', 'Overdue ' + ago(-d)]); else if (d === 0) r.push(['hot', 'Due today']); else if (d === 1) r.push(['hot', 'Due tomorrow']); else r.push(['', 'Due ' + fmt(t.deadline)]); }
  if (t.priority === 2) r.push(['pr', 'Urgent']); else if (t.priority === 1) r.push(['pr', 'Important']);
  if (snoozed(t)) r.push(['', 'Snoozed till ' + fmt(t.snoozeUntil)]);
  const idle = daysSince(t.touched); if (c && c.kind === 'do' && idle >= 5) r.push(['', 'Untouched ' + idle + ' days']);
  return r;
}
function ranked(list) { const top = curPlan?.top || []; return list.sort((a, b) => { const ia = top.indexOf(a.id), ib = top.indexOf(b.id); if (ia !== ib) { if (ia < 0) return 1; if (ib < 0) return -1; return ia - ib; } return score(b) - score(a); }); }

/* ---------- storage ---------- */
const writing = new Map();
const setSync = s => { $('#sync').textContent = s; };
function persist(t, silent) { t.touched = now(); tasks.set(t.id, t); if (!silent) render(); queueWrite(t.id); }
function drop(id) { tasks.delete(id); render(); queueWrite(id); }
async function queueWrite(id) {
  let w = writing.get(id); if (!w) { w = { busy: false, dirty: false }; writing.set(id, w); }
  if (w.busy) { w.dirty = true; return; }
  w.busy = true; setSync('Saving…');
  try {
    do {
      w.dirty = false;
      const t = tasks.get(id);
      let r;
      if (!t) { r = saved.has(id) ? await sb.from('tasks').delete().eq('id', id) : { error: null }; saved.delete(id); }
      else if (saved.has(id)) { const { id: _, ...row } = toRow(t); r = await sb.from('tasks').update(row).eq('id', id); }
      else { r = await sb.from('tasks').insert(toRow(t)); if (!r.error) saved.add(id); }
      if (r.error) throw r.error;
    } while (w.dirty);
    setSync('All changes saved · synced across your devices');
  } catch (e) { console.error(e); setSync('Could not save the last change (' + (e.message || 'error') + '). It will retry on your next change.'); }
  finally { w.busy = false; }
}
async function loadAll() {
  const [{ data: rows, error }, fam] = await Promise.all([sb.from('tasks').select('*'), loadFamilies()]);
  if (error) { setSync('Could not load your tasks: ' + error.message); return; }
  tasks = new Map(rows.map(r => [r.id, fromRow(r)])); saved = new Set(rows.map(r => r.id));
  mode = 'db'; setSync('All changes saved · synced across your devices'); render();
}
async function loadFamilies() {
  const { data: fm } = await sb.from('family_members').select('family_id,user_id');
  const ids = [...new Set((fm || []).map(x => x.family_id))];
  const { data: fs } = ids.length ? await sb.from('families').select('id,name,invite_code').in('id', ids) : { data: [] };
  const uids = [...new Set((fm || []).map(x => x.user_id))];
  const { data: ps } = uids.length ? await sb.from('profiles').select('id,name').in('id', uids) : { data: [] };
  families = (fs || []).map(f => ({ ...f, members: (fm || []).filter(x => x.family_id === f.id).map(x => x.user_id) }));
  people = new Map((ps || []).map(p => [p.id, p.name || 'Someone']));
  people.set(me, profile?.name || 'You');
}
function subscribe() {
  sb.channel('tasks').on('postgres_changes', { event: '*', schema: 'public', table: 'tasks' }, p => {
    if (p.eventType === 'DELETE') { const id = p.old?.id; if (id && !writing.get(id)?.busy) { tasks.delete(id); saved.delete(id); } }
    else { const r = p.new; if (writing.get(r.id)?.busy) return; tasks.set(r.id, fromRow(r)); saved.add(r.id); }
    render(); if (openId && openId[0] !== '_' && !document.activeElement?.closest('#sheet')) renderSheet();
  }).subscribe();
}

/* ---------- actions ---------- */
function snap(t, msg) { undo = { prev: clone(t), msg }; showToast(msg, true); }
function act(t, msg, fn) { snap(t, msg); fn(t); persist(t); }
function completeStep(t, verb) {
  if (!cur(t)) return;
  act(t, '', x => { const s = cur(x); s.done = true; s.doneAt = now(); log(x, (verb || 'Done') + ': ' + s.text); x.snoozeUntil = null; enter(cur(x)); });
  const n = cur(t); showToast(n ? 'Next up: ' + n.text : 'Step done. Is there a next step?', true); pulse(t.id);
}
function nudge(t) { act(t, 'Follow-up logged. Reminding you again in 3 days.', x => { const c = cur(x); c.nudges++; c.followUp = addDays(today(), 3); log(x, 'Followed up on: ' + c.text); }); }
function snoozeTo(t, d) { menuId = null; act(t, 'Snoozed until ' + fmt(d), x => { x.snoozeUntil = d; log(x, 'Snoozed until ' + d); }); }
function finish(t) { act(t, 'Chain complete: ' + t.title, x => { x.steps.forEach(s => { if (!s.done) { s.done = true; s.doneAt = now(); } }); x.done = true; x.doneAt = now(); log(x, 'Completed'); }); }
function addNext(t, text, kind) { if (!text.trim()) return; act(t, '', x => { const s = normStep({ text: text.trim(), kind }); x.steps.push(s); enter(s); log(x, 'Added step: ' + s.text); }); showToast('Next up: ' + text.trim(), true); pulse(t.id); }
function poke(t) { act(t, 'Nudged ' + nameOf(t.to) + '. It shows on their Today list.', x => { x.nudgedAt = now(); x.nudgedBy = me; log(x, 'Sent a nudge'); }); }
function pulse(id) { requestAnimationFrame(() => { const el = document.querySelector('[data-card="' + CSS.escape(id) + '"]'); if (el) { el.classList.remove('pop'); void el.offsetWidth; el.classList.add('pop'); } }); }
let toastT; function showToast(msg, canUndo) { if (!msg) return; $('#tmsg').textContent = msg; $('#tundo').hidden = !canUndo || !undo; $('#toast').hidden = false; clearTimeout(toastT); toastT = setTimeout(() => { $('#toast').hidden = true; }, 6000); }
$('#tundo').onclick = () => { if (!undo) return; const p = undo.prev; undo = null; persist(p); $('#toast').hidden = true; if (openId === p.id) renderSheet(); };

/* ---------- Claude (server) ---------- */
async function api(path, body) {
  const r = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + session.access_token }, body: JSON.stringify(body || {}) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || 'Something went wrong');
  return j;
}
async function planDay() {
  if (!active().length) { showToast('Nothing to plan yet. Add a task first.'); return; }
  const b = $('#planBtn'); b.textContent = 'Claude is planning…'; b.disabled = true;
  try {
    const r = await api('/api/plan', { today: today(), weekday: new Date().toLocaleDateString('en', { weekday: 'long' }) });
    curPlan = { date: today(), brief: r.brief || '', top: r.top || [], tips: r.tips || {} };
    try { localStorage.setItem('chains.plan', JSON.stringify(curPlan)); } catch {}
    location.hash = 'today'; view = 'today'; render();
  } catch (e) { showToast('Claude could not plan right now: ' + e.message); }
  finally { b.textContent = 'Re-plan my day with Claude'; b.disabled = false; }
}

/* ---------- import ---------- */
let imp = { items: [], status: '', busy: false };
function openImport() { openId = '_import'; $('#scrim').hidden = false; renderSheet(); }
function renderImport() {
  const its = imp.items;
  $('#sheet').innerHTML = '<div class="hd"><span class="meta">Bring in deadlines</span><button class="btn sm ghost" data-act="close">Close</button></div><h3 class="sh">Find bills, card dues and renewals</h3><p class="meta">Paste a bank or insurance email, a statement, a CRED or Chronicle export, or a list you typed. Claude suggests tasks; nothing is added until you confirm.</p><div class="imbox"><textarea id="imtxt" placeholder="Paste anything with dates and amounts"></textarea><div class="acts"><button class="btn go sm" data-act="imtext"' + (imp.busy ? ' disabled' : '') + '>Find deadlines</button><label class="btn sm file">Upload a text or CSV file<input type="file" id="imfile" accept=".csv,.txt,.tsv,.json"></label></div></div><p class="meta">' + esc(imp.status) + '</p>' +
    (its.length ? '<h2>Suggestions</h2><div class="steps">' + its.map((x, i) => '<label class="srow imrow' + (x.dup ? ' dn' : '') + '"><input type="checkbox" data-imi="' + i + '" ' + (x.on ? 'checked' : '') + '><div><div class="stx">' + esc(x.title) + '</div><div class="sopt">' + (x.deadline ? '<span class="chip">Due ' + esc(fmt(x.deadline)) + '</span>' : '') + (x.amount ? '<span>' + esc(x.amount) + '</span>' : '') + '<span>' + esc(x.source) + '</span>' + (x.dup ? '<span>already on your list</span>' : '') + '</div><div class="meta">First step: ' + esc(x.first_step) + '</div></div></label>').join('') + '</div><div class="acts"><button class="btn go" data-act="imadd">Add ' + its.filter(x => x.on).length + ' to my list</button></div>' : '');
}
async function importText(txt, label) {
  if (!txt.trim()) return;
  imp.busy = true; imp.status = 'Claude is reading ' + label + '…'; renderImport();
  try {
    const r = await api('/api/import', { text: txt.slice(0, 30000), label, today: today() });
    const have = [...tasks.values()];
    for (const x of r.items || []) {
      x.dup = have.some(t => t.title.toLowerCase() === x.title.toLowerCase() && t.deadline === x.deadline); x.on = !x.dup;
      if (!imp.items.some(y => y.title === x.title && y.deadline === x.deadline)) imp.items.push(x);
    }
    imp.items.sort((a, b) => (a.deadline || '9').localeCompare(b.deadline || '9'));
    imp.status = imp.items.length ? 'Found ' + imp.items.length + '. Untick anything you don’t want.' : 'No deadlines found in ' + label + '.';
  } catch (e) { imp.status = 'Could not read that: ' + e.message; }
  imp.busy = false; renderImport();
}
function importAdd() {
  const sel = imp.items.filter(x => x.on);
  for (const x of sel) {
    const t = newTask({ title: x.title, from: me, to: me, deadline: x.deadline, amount: x.amount, notes: [x.amount, 'From ' + x.source].filter(Boolean).join(' · '), steps: [{ text: x.first_step || x.title }] }, today(), me);
    persist(t, true);
  }
  imp = { items: [], status: '', busy: false }; closeSheet(); showToast('Added ' + sel.length + ' task' + (sel.length === 1 ? '' : 's'));
}

/* ---------- rendering ---------- */
const doneOn = (ts, day) => ts && ds(new Date(ts)) === day;
function wins(day) { const out = []; for (const t of tasks.values()) if (mine(t)) for (const s of t.steps) if (s.done && doneOn(s.doneAt, day)) out.push({ t, s }); return out.sort((a, b) => a.s.doneAt - b.s.doneAt); }
function trail(t) {
  const d = t.steps.filter(s => s.done); if (!d.length) return '';
  const open = expanded.has(t.id) || t.done, show = open ? d : d.slice(-2), more = d.length - show.length, T = today();
  return '<div class="trail">' + (more ? '<button class="tm" data-act="trail">+' + more + ' earlier</button>' : '') + show.map(s => '<span class="ts' + (doneOn(s.doneAt, T) ? ' new' : '') + '">' + esc(s.text) + '</span>').join('') + (open && !t.done && d.length > 2 ? '<button class="tm" data-act="trail">Show less</button>' : '') + '</div>';
}
function lastUpdate(t) { const l = [...t.log].reverse().find(l => l.by && l.by !== me); if (!l) return 'No update from ' + nameOf(t.to) + ' yet'; const d = daysSince(l.ts); return nameOf(l.by) + ': ' + l.text + ' · ' + (d < 1 ? 'today' : d === 1 ? 'yesterday' : d + ' days ago'); }
function card(t, focus) {
  const T = today(), c = cur(t), nd = t.steps.filter(s => s.done).length, next = c ? t.steps[t.steps.indexOf(c) + 1] : null, lastDone = [...t.steps].reverse().find(s => s.done);
  const chips = reasons(t).map(([k, v]) => '<span class="chip ' + k + '">' + esc(v) + '</span>').join('') +
    (nd && !t.done ? '<span class="chip ok">' + nd + ' step' + (nd > 1 ? 's' : '') + ' done</span>' : '') +
    (t.to === me && t.from !== me ? '<span class="chip fam">From ' + esc(nameOf(t.from)) + '</span>' : '') +
    (asked(t) ? '<span class="chip fam">' + esc(nameOf(t.to)) + ' is on it</span>' : '') +
    (t.nudgedAt && t.to === me && t.nudgedBy !== me && daysSince(t.nudgedAt) < 2 && !t.done ? '<span class="chip hot">' + esc(nameOf(t.nudgedBy)) + ' nudged you</span>' : '');
  let body = '', acts = ''; const id = esc(t.id); const same = c && nd === 0 && c.text === t.title;
  if (asked(t) && !t.done) { body = '<div class="step w">' + (c ? esc(c.text) : 'Deciding the next step') + '</div><div class="sub">' + esc(lastUpdate(t)) + '</div>'; acts = '<button class="btn sm" data-act="poke">Nudge ' + esc(nameOf(t.to)) + '</button>'; }
  else if (t.done) { body = '<div class="step">' + esc(t.title) + '</div><div class="sub">Finished ' + esc(fmt(ds(new Date(t.doneAt || now())))) + ' · ' + nd + ' step' + (nd > 1 ? 's' : '') + '</div>'; acts = '<button class="btn sm" data-act="reopen">Reopen</button>'; }
  else if (!c) { body = '<div class="ask"><p>' + (lastDone ? 'Nice, “' + esc(lastDone.text) + '” is done. Is that it, or is there a next step?' : 'What is the first step?') + '</p><form data-form="next"><input name="s" placeholder="Next step, e.g. Send documents to agent" aria-label="Next step"><button class="btn sm go" type="submit">Add next step</button></form><div class="acts"><button class="btn sm go" data-act="finish">That’s it, all done</button><button class="btn sm" data-act="nwait" data-d="2">Waiting on someone, check in 2 days</button><button class="btn sm" data-act="nwait" data-d="7">Check in a week</button><button class="btn sm ghost" data-act="sz" data-d="1">Decide tomorrow</button></div></div>'; }
  else if (c.kind === 'wait') { const f = c.followUp || T, late = diff(T, f), since = c.started ? diff(T, c.started) : 0; body = '<div class="step w">' + esc(c.text) + '</div><div class="sub' + (late >= 0 ? ' hot' : '') + '">' + (late >= 0 ? 'Time to follow up · ' : '') + (since > 0 ? 'Waiting ' + ago(since) : 'Started waiting today') + (c.nudges ? ' · followed up ' + c.nudges + '×' : '') + ' · ' + (late > 0 ? 'follow-up was due ' + esc(fmt(f)) : late === 0 ? 'follow up today' : 'follow up ' + esc(fmt(f))) + '</div>'; acts = '<button class="btn sm go" data-act="done">Heard back</button><button class="btn sm" data-act="nudge">I followed up</button>'; }
  else { body = '<div class="step">' + esc(c.text) + '</div>' + (next ? '<div class="sub">Then: ' + esc(next.text) + '</div>' : ''); acts = '<button class="btn sm go" data-act="done">Done</button>'; }
  const tip = curPlan?.tips?.[t.id] && !t.done ? '<div class="tip">' + esc(curPlan.tips[t.id]) + '</div>' : '';
  const menu = menuId === t.id ? '<div class="menu"><span class="meta">Back on</span><button class="btn sm" data-act="sz" data-d="1">Tomorrow</button><button class="btn sm" data-act="sz" data-d="3">In 3 days</button><button class="btn sm" data-act="sz" data-d="7">Next week</button><input type="date" data-act="szd" aria-label="Pick a date" min="' + addDays(T, 1) + '"></div>' : '';
  if (!t.done && c && !asked(t)) acts += '<button class="btn sm" data-act="menu" aria-expanded="' + (menuId === t.id) + '">Later</button>';
  if (snoozed(t)) acts += '<button class="btn sm ghost" data-act="unsz">Unsnooze</button>';
  acts += '<button class="btn sm ghost" data-act="open">Open</button>';
  return '<article class="card' + (focus ? ' focus' : '') + '" data-card="' + id + '" data-id="' + id + '"><div class="top">' + (same || t.done ? '' : '<button class="t" data-act="open">' + esc(t.title) + '</button>') + chips + '</div>' + trail(t) + body + tip + '<div class="acts">' + acts + '</div>' + menu + '</article>';
}
const empty = (h, p, btn) => '<div class="empty"><strong>' + h + '</strong>' + p + (btn || '') + '</div>';
function winsList() {
  const w = wins(today()), fin = [...tasks.values()].filter(t => t.done && mine(t) && doneOn(t.doneAt, today()));
  if (!w.length) return '';
  return '<h2>Done today</h2><div class="wins">' + w.map(({ t, s }) => '<div class="win" data-id="' + esc(t.id) + '"><span class="ck">✓</span><span>' + esc(s.text) + (s.text !== t.title ? ' <small>' + esc(t.title) + '</small>' : '') + '</span></div>').join('') + fin.map(t => '<div class="win big"><span class="ck">★</span><span>Finished the whole chain: ' + esc(t.title) + '</span></div>').join('') + '</div>';
}
function renderToday() {
  const list = ranked(active().filter(inToday)); let h;
  if (!list.length) { const anyAct = active().length, n = wins(today()).length; h = empty(anyAct ? (n ? 'You cleared today' : 'Nothing needs you today') : 'No tasks yet', anyAct ? (n ? n + ' step' + (n > 1 ? 's' : '') + ' done today. Everything else is waiting on someone or scheduled for later.' : 'Everything else is waiting on someone or scheduled for later. Check Upcoming.') : 'Type a task above, as one line. When you tick it, I’ll ask whether it’s done or what the next step is.' + (cfg.botNumber ? ' You can also send tasks on WhatsApp: open ⚙︎ to link your number.' : '')); }
  else { const f = list.slice(0, 3), r = list.slice(3); h = '<h2>Do these first</h2><div class="list">' + f.map(t => card(t, true)).join('') + '</div>' + (r.length ? '<h2>Also on today</h2><div class="list">' + r.map(t => card(t)).join('') + '</div>' : ''); }
  return h + winsList();
}
function renderWaiting() { const list = active().filter(t => cur(t)?.kind === 'wait').sort((a, b) => (cur(a).followUp || '').localeCompare(cur(b).followUp || '')); return list.length ? '<h2>Waiting on someone else, sorted by follow-up date</h2><div class="list">' + list.map(t => card(t)).join('') + '</div>' : empty('Nobody to chase', 'When a step is a wait, it lands here with a follow-up date, and comes back to Today on that day.'); }
function renderUpcoming() {
  const T = today(), end = addDays(T, 30), ev = {}; const add = (d, k, txt, id) => { if (d > T && d <= end) (ev[d] = ev[d] || []).push({ k, txt, id }); };
  for (const t of active()) { const c = cur(t); if (c?.kind === 'wait' && c.followUp) add(c.followUp, 'Follow up', c.text + ' · ' + t.title, t.id); if (t.deadline) add(t.deadline, 'Deadline', t.title, t.id); if (t.snoozeUntil) add(t.snoozeUntil, 'Back on list', t.title, t.id); }
  const days = Object.keys(ev).sort(); const overdue = active().filter(t => t.deadline && t.deadline < T);
  return (overdue.length ? '<h2>Past deadline</h2><div class="list">' + overdue.map(t => card(t)).join('') + '</div>' : '') + (days.length ? '<h2>Next 30 days</h2>' + days.map(d => '<div class="day"><div class="dl">' + esc(pd(d).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })) + '<small>' + esc(diff(d, T) === 1 ? 'tomorrow' : pd(d).toLocaleDateString(undefined, { weekday: 'long' })) + '</small></div><div>' + ev[d].map(e => '<div class="ev" data-id="' + esc(e.id) + '" data-act="open" role="button" tabindex="0"><span class="k">' + e.k + '</span><span class="et">' + esc(e.txt) + '</span></div>').join('') + '</div></div>').join('') : empty('A clear month', 'Deadlines, follow-ups and snoozed tasks show here by date.'));
}
function renderAll() { const list = active().sort((a, b) => score(b) - score(a)); return list.length ? '<h2>' + list.length + ' open chain' + (list.length > 1 ? 's' : '') + ', most pressing first</h2><div class="list">' + list.map(t => card(t)).join('') + '</div>' : empty('No open chains', 'Add one above.'); }
function renderDone() { const list = [...tasks.values()].filter(t => t.done && mine(t)).sort((a, b) => (b.doneAt || 0) - (a.doneAt || 0)); return list.length ? '<h2>Finished</h2><div class="list">' + list.map(t => card(t)).join('') + '</div>' : empty('Nothing finished yet', 'Completed chains collect here.'); }
const inviteUrl = f => location.origin + '/?join=' + f.invite_code;
function renderFamily() {
  let setup;
  if (!families.length) setup = '<div class="setup"><h3>Add your family</h3><p>Make a family group, then send the invite link to your father or anyone else on WhatsApp. Once they join, you can ask each other to do things and follow every step they tick.</p><form class="nick" data-form="fam"><label>Family name <input name="s" placeholder="e.g. Mehta family"></label><button class="btn sm go" type="submit">Create family</button></form></div>';
  else setup = families.map(f => '<div class="setup"><h3>' + esc(f.name) + '</h3><p>' + f.members.map(i => '<span class="chip">' + esc(i === me ? 'You' : nameOf(i)) + '</span>').join(' ') + '</p>' + (f.members.length < 2 ? '<p class="meta">Nobody else yet. Send this link so they can join:</p>' : '<p class="meta">Invite someone else with this link:</p>') + '<div class="invite"><input readonly value="' + esc(inviteUrl(f)) + '" aria-label="Invite link"><button class="btn sm go" data-act="share" data-fid="' + esc(f.id) + '">Send invite</button></div></div>').join('');
  const forMe = [...tasks.values()].filter(t => t.to === me && t.from !== me && !t.done), byMe = [...tasks.values()].filter(t => asked(t) && !t.done),
    fin = [...tasks.values()].filter(t => t.from !== t.to && t.done && daysSince(t.doneAt) <= 30).sort((a, b) => b.doneAt - a.doneAt);
  return setup + (forMe.length ? '<h2>Asked of you</h2><div class="list">' + forMe.map(t => card(t)).join('') + '</div>' : '') + (byMe.length ? '<h2>You asked</h2><div class="list">' + byMe.map(t => card(t)).join('') + '</div>' : '') +
    (fin.length ? '<h2>Finished in the last 30 days</h2><div class="wins">' + fin.map(t => '<div class="win" data-id="' + esc(t.id) + '"><span class="ck">★</span><span>' + esc(t.title) + ' <small>' + esc(t.to === me ? 'you did this for ' + nameOf(t.from) : nameOf(t.to) + ' did this') + '</small></span></div>').join('') + '</div>' : '') +
    (!forMe.length && !byMe.length && others().length ? empty('Nothing shared right now', 'When you add a task, choose a person next to Add to ask them.') : '');
}
function render() {
  if (!me) return;
  const T = today();
  $('#date').textContent = new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
  const act = active(), td = act.filter(inToday), wt = act.filter(t => cur(t)?.kind === 'wait');
  const counts = { today: td.length, waiting: wt.length, upcoming: '', family: [...tasks.values()].filter(t => t.to === me && t.from !== me && !t.done).length, all: act.length, done: '' };
  const qf = $('#qfor'), op = others(); qf.hidden = !op.length; const qv = qf.value;
  qf.innerHTML = '<option value="">For me</option>' + op.map(i => '<option value="' + esc(i) + '">Ask ' + esc(nameOf(i)) + '</option>').join(''); qf.value = op.includes(qv) ? qv : '';
  $('#tabs').innerHTML = Object.entries(VIEWS).map(([k, v]) => '<a href="#' + k + '" class="' + (k === view ? 'on' : '') + '"' + (k === view ? ' aria-current="page"' : '') + '>' + v + (counts[k] ? '<span>' + counts[k] + '</span>' : '') + '</a>').join('');
  $('#vt').textContent = VIEWS[view];
  if (mode === 'loading') { $('#view').innerHTML = '<div class="empty">Loading your chains…</div>'; return; }
  const late = wt.filter(t => (cur(t).followUp || T) <= T).length, dueSoon = act.filter(t => t.deadline && t.deadline <= addDays(T, 1)).length, todo = td.length;
  $('#brief').innerHTML = act.length ? (todo ? '<b>' + todo + ' thing' + (todo > 1 ? 's' : '') + '</b> need you today' : 'Nothing needs you today') + (late ? ', including <span class="hot">' + late + ' follow-up' + (late > 1 ? 's' : '') + '</span>' : '') + (dueSoon ? '. <span class="hot">' + dueSoon + ' due by tomorrow</span>' : '') + '. ' + (wt.length - late > 0 ? (wt.length - late) + ' more waiting on others.' : '') : 'Every errand is a chain of steps. Add one and I will keep track of the next step for you.';
  const w = wins(T), fin = [...tasks.values()].filter(x => x.done && mine(x) && doneOn(x.doneAt, T)).length; let wk = 0; for (let i = 0; i < 7; i++) wk += wins(addDays(T, -i)).length;
  const pg = $('#prog'); pg.hidden = !w.length && !wk;
  pg.innerHTML = '<div class="dots">' + w.map(() => '<i></i>').join('') + '</div><span>' + (w.length ? '<b>' + w.length + ' step' + (w.length > 1 ? 's' : '') + '</b> done today' : 'No steps done yet today') + (fin ? ' · <b>' + fin + ' task' + (fin > 1 ? 's' : '') + ' finished</b>' : '') + ' · ' + wk + ' this week</span>';
  const p = $('#plan'); if (curPlan?.brief) { p.hidden = false; p.innerHTML = '<b>Claude’s plan for today.</b> ' + esc(curPlan.brief); } else p.hidden = true;
  if (curPlan) $('#planBtn').textContent = 'Re-plan my day with Claude';
  $('#view').innerHTML = { today: renderToday, waiting: renderWaiting, upcoming: renderUpcoming, family: renderFamily, all: renderAll, done: renderDone }[view]();
}

/* ---------- sheets ---------- */
function openSheet(id) { openId = id; delArm = false; renderSheet(); $('#scrim').hidden = false; }
function closeSheet() { openId = null; $('#scrim').hidden = true; render(); }
function renderSettings() {
  const wa = profile?.whatsapp;
  $('#sheet').innerHTML = '<div class="hd"><span class="meta">Settings</span><button class="btn sm ghost" data-act="close">Close</button></div>' +
    '<form class="fld" data-form="name"><span>Your name, as family sees it</span><div class="setrow"><input name="s" value="' + esc(profile?.name || '') + '" style="flex:1"><button class="btn sm" type="submit">Save</button></div></form>' +
    '<h2>WhatsApp</h2>' + (!cfg.botNumber ? '<p class="meta">The WhatsApp bot is not set up yet.</p>' : wa ? '<p>Linked to <b>' + esc(wa) + '</b>. Message <a href="https://wa.me/' + esc(cfg.botNumber) + '" target="_blank" rel="noopener">+' + esc(cfg.botNumber) + '</a> things like “renew car insurance by 20th” or “called the agent, waiting for a quote”.</p><label class="setrow"><input type="checkbox" data-act="brief" ' + (profile.brief ? 'checked' : '') + '> Send me a morning brief at 8 AM</label><button class="btn sm ghost danger" data-act="unlink">Unlink WhatsApp</button>' :
      '<p>Send tasks and updates from WhatsApp. Tap below to get a code, then send it to the bot.</p><div id="linkbox"><button class="btn go sm" data-act="linkcode">Link my WhatsApp</button></div>') +
    '<h2>Install on your phone</h2><p class="meta">iPhone: open this page in Safari, tap Share, then “Add to Home Screen”. Android: open the Chrome menu and tap “Install app”.</p>' +
    '<div class="acts"><button class="btn" data-act="signout">Sign out</button></div>';
}
function renderSheet() {
  if (openId === '_import') return renderImport();
  if (openId === '_settings') return renderSettings();
  const t = tasks.get(openId); if (!t) { closeSheet(); return; }
  const op = others(), c = cur(t), canEdit = t.from === me;
  const who = (op.length && !t.done && canEdit) ? '<label class="fld"><span>Who does this</span><select data-f="to">' + [me, ...op].map(i => '<option value="' + esc(i) + '"' + (t.to === i ? ' selected' : '') + '>' + esc(i === me ? 'Me' : nameOf(i)) + '</option>').join('') + '</select></label>' : (t.from !== t.to ? '<p class="meta">' + (t.from === me ? 'You asked ' + esc(nameOf(t.to)) : esc(nameOf(t.from)) + ' asked you') + '</p>' : '');
  $('#sheet').innerHTML = '<div class="hd"><span class="meta">' + (t.done ? 'Finished' : t.steps.filter(x => x.done).length + ' steps done so far') + '</span><button class="btn sm ghost" data-act="close" aria-label="Close">Close</button></div><input class="tt" data-f="title" value="' + esc(t.title) + '" aria-label="Task name"><div class="row2"><label class="fld"><span>Deadline</span><input type="date" data-f="deadline" value="' + esc(t.deadline || '') + '"></label><div class="fld"><span>Priority</span><div class="seg">' + ['Normal', 'Important', 'Urgent'].map((n, i) => '<button data-act="pr" data-v="' + i + '" class="' + (t.priority === i ? 'on' : '') + '">' + n + '</button>').join('') + '</div></div></div>' + who +
    '<h2>Steps</h2><div class="steps">' + t.steps.map((s, i) => '<div class="srow' + (s === c ? ' cur' : '') + (s.done ? ' dn' : '') + '" data-sid="' + esc(s.id) + '"><input type="checkbox" data-act="chk" ' + (s.done ? 'checked' : '') + ' aria-label="Done"><div><input class="stx" data-sf="text" value="' + esc(s.text) + '" aria-label="Step ' + (i + 1) + '"><div class="sopt"><button class="kind' + (s.kind === 'wait' ? ' wt' : '') + '" data-act="kind">' + (s.kind === 'wait' ? 'Waiting on someone' : 'I do this') + '</button>' + (s.kind === 'wait' && !s.done ? '<label>follow up <input type="date" data-sf="followUp" value="' + esc(s.followUp || '') + '"></label>' : '') + (s.done && s.doneAt ? '<span>done ' + esc(fmt(ds(new Date(s.doneAt)))) + '</span>' : '') + '</div></div><div class="sbtn"><button data-act="up" aria-label="Move up" ' + (i ? '' : 'disabled') + '>↑</button><button data-act="dn" aria-label="Move down" ' + (i < t.steps.length - 1 ? '' : 'disabled') + '>↓</button><button data-act="del" aria-label="Delete step">✕</button></div></div>').join('') + '</div><form class="addst" data-form="addst"><input name="s" placeholder="Add a step" aria-label="Add a step"><button class="btn" type="submit">Add</button></form>' +
    '<label class="fld"><span>Notes, contacts, policy numbers</span><textarea data-f="notes">' + esc(t.notes) + '</textarea></label><div class="acts">' + (t.done ? '<button class="btn" data-act="reopen">Reopen</button>' : '<button class="btn go" data-act="finish">Mark whole chain done</button>') + (canEdit ? '<button class="btn ghost danger" data-act="delete">' + (delArm ? 'Tap again to delete' : 'Delete') + '</button>' : '') + '</div>' +
    (t.log.length ? '<h2>History</h2><ul class="log">' + t.log.slice(-8).reverse().map(l => '<li>' + esc(new Date(l.ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })) + ' · ' + (l.by && l.by !== me ? esc(nameOf(l.by)) + ': ' : '') + esc(l.text) + '</li>').join('') + '</ul>' : '');
}
function sheetEdit(fn, rerender) { const t = tasks.get(openId); if (!t) return; fn(t); persist(t, true); if (rerender) renderSheet(); }

/* ---------- events ---------- */
document.addEventListener('click', async e => {
  const b = e.target.closest('[data-act]'); if (!b || b.disabled) return; const a = b.dataset.act; if (a === 'szd' || a === 'brief') return;
  const host = b.closest('[data-id]'); const t = host ? tasks.get(host.dataset.id) : (openId && b.closest('#sheet') ? tasks.get(openId) : null); const sid = b.closest('[data-sid]')?.dataset.sid;
  switch (a) {
    case 'done': return completeStep(t, cur(t)?.kind === 'wait' ? 'Reply received' : 'Done');
    case 'nudge': return nudge(t);
    case 'poke': return poke(t);
    case 'imtext': return importText($('#imtxt').value, 'the pasted text');
    case 'imadd': return importAdd();
    case 'menu': menuId = menuId === t.id ? null : t.id; return render();
    case 'sz': return snoozeTo(t, addDays(today(), +b.dataset.d));
    case 'unsz': return act(t, 'Back on your list', x => { x.snoozeUntil = null; });
    case 'open': return openSheet(t.id);
    case 'nwait': { const inp = host.querySelector('[name=s]'), txt = inp && inp.value.trim() || 'Wait for a reply'; addNext(t, txt, 'wait'); const s = cur(t); if (s) { s.followUp = addDays(today(), +b.dataset.d || 3); persist(t); } return; }
    case 'trail': expanded.has(t.id) ? expanded.delete(t.id) : expanded.add(t.id); return render();
    case 'finish': finish(t); if (openId) closeSheet(); return;
    case 'reopen': act(t, 'Reopened ' + t.title, x => { x.done = false; x.doneAt = null; if (!cur(x)) { const l = x.steps[x.steps.length - 1]; if (l) l.done = false; } log(x, 'Reopened'); }); if (openId) renderSheet(); return;
    case 'close': return closeSheet();
    case 'pr': return sheetEdit(x => { x.priority = +b.dataset.v; }, true);
    case 'chk': return sheetEdit(x => { const s = x.steps.find(s => s.id === sid); const was = cur(x); s.done = b.checked; s.doneAt = b.checked ? now() : null; log(x, (b.checked ? 'Done: ' : 'Undone: ') + s.text); const c = cur(x); if (c && c !== was) enter(c); }, true);
    case 'kind': return sheetEdit(x => { const s = x.steps.find(s => s.id === sid); s.kind = s.kind === 'wait' ? 'do' : 'wait'; if (s.kind === 'wait' && s === cur(x)) enter(s); }, true);
    case 'up': case 'dn': return sheetEdit(x => { const i = x.steps.findIndex(s => s.id === sid), j = a === 'up' ? i - 1 : i + 1; if (j < 0 || j >= x.steps.length) return; [x.steps[i], x.steps[j]] = [x.steps[j], x.steps[i]]; enter(cur(x)); }, true);
    case 'del': return sheetEdit(x => { snap(x, 'Step deleted'); x.steps = x.steps.filter(s => s.id !== sid); enter(cur(x)); }, true);
    case 'delete': if (!delArm) { delArm = true; return renderSheet(); } snap(t, 'Deleted ' + t.title); drop(t.id); openId = null; $('#scrim').hidden = true; return;
    case 'share': { const f = families.find(x => x.id === b.dataset.fid); const url = inviteUrl(f); const text = 'Join our family on Chain Tracker, so we can share tasks: ' + url; if (navigator.share) { try { await navigator.share({ text }); } catch {} } else { window.open('https://wa.me/?text=' + encodeURIComponent(text), '_blank'); } return; }
    case 'linkcode': { const { data, error } = await sb.rpc('new_link_code'); if (error) return showToast('Could not make a code: ' + error.message); const msg = 'LINK ' + data; $('#linkbox').innerHTML = '<p>Send this message to the bot within 30 minutes:</p><div class="codebox">' + esc(msg) + '</div><p><a class="btn go sm" href="https://wa.me/' + esc(cfg.botNumber) + '?text=' + encodeURIComponent(msg) + '" target="_blank" rel="noopener">Open WhatsApp</a></p><p class="meta">Once it replies, close and reopen settings to see it linked.</p>'; return; }
    case 'unlink': await sb.rpc('unlink_whatsapp'); await loadProfile(); return renderSettings();
    case 'signout': await sb.auth.signOut(); location.href = '/'; return;
  }
});
document.addEventListener('change', async e => {
  const el = e.target;
  if (el.dataset.imi != null) { imp.items[+el.dataset.imi].on = el.checked; return renderImport(); }
  if (el.id === 'imfile' && el.files.length) { const f = el.files[0]; return importText(await f.text(), f.name); }
  if (el.dataset.act === 'brief') { await sb.from('profiles').update({ brief: el.checked }).eq('id', me); profile.brief = el.checked; return; }
  if (el.dataset.act === 'szd' && el.value) { const t = tasks.get(el.closest('[data-id]').dataset.id); return snoozeTo(t, el.value); }
  if (!openId || openId[0] === '_') return;
  if (el.dataset.f === 'to') { sheetEdit(x => { x.to = el.value; log(x, el.value === me ? 'Took this back' : 'Asked ' + nameOf(el.value) + ' to do this'); }); render(); return; }
  if (el.dataset.f) { const f = el.dataset.f; sheetEdit(x => { if (f === 'deadline') x.deadline = okDate(el.value) ? el.value : null; else if (f === 'title') x.title = el.value.trim() || x.title; else x[f] = el.value; }); }
  else if (el.dataset.sf) { const sid = el.closest('[data-sid]').dataset.sid, f = el.dataset.sf; sheetEdit(x => { const s = x.steps.find(s => s.id === sid); if (f === 'followUp') s.followUp = okDate(el.value) ? el.value : null; else s.text = el.value.trim() || s.text; }); }
});
document.addEventListener('submit', async e => {
  const f = e.target; e.preventDefault();
  if (f.id === 'qa') {
    const v = $('#qin').value.trim(); if (!v) return; const p = parseQuick(v, today()); const to = $('#qfor').value || me;
    const t = newTask({ title: p.title, from: me, to, deadline: p.deadline, priority: p.priority, steps: p.steps }, today(), me);
    persist(t); $('#qin').value = ''; $('#qfor').value = '';
    showToast(to !== me ? 'Asked ' + nameOf(to) + '. Follow it under Family.' : 'Added ' + t.title);
    if (view !== 'today' && view !== 'all') location.hash = 'today';
    return;
  }
  if (f.id === 'emailForm' || f.id === 'phoneForm') return;
  const v = f.s?.value || '';
  if (f.dataset.form === 'fam') { const { error } = await sb.rpc('create_family', { fname: v }); if (error) return showToast('Could not create family: ' + error.message); await loadFamilies(); render(); return; }
  if (f.dataset.form === 'name') { const n = v.trim().slice(0, 40); const { error } = await sb.from('profiles').update({ name: n }).eq('id', me); if (error) return showToast('Could not save: ' + error.message); profile.name = n; people.set(me, n); showToast('Saved'); return; }
  if (f.dataset.form === 'next') { const t = tasks.get(f.closest('[data-id]').dataset.id); addNext(t, v, /^(wait|await|hear back)/i.test(v) ? 'wait' : 'do'); }
  else if (f.dataset.form === 'addst' && v.trim()) { sheetEdit(x => { const s = normStep({ text: v.trim(), kind: /^(wait|await|hear back)/i.test(v) ? 'wait' : 'do' }); const had = cur(x); x.steps.push(s); if (!had) { enter(s); x.done = false; } log(x, 'Added step: ' + s.text); }, true); setTimeout(() => $('#sheet [name=s]')?.focus(), 0); }
});
document.addEventListener('keydown', e => { if (e.key === 'Escape') { if (openId) closeSheet(); else if (menuId) { menuId = null; render(); } } else if ((e.key === 'n' || e.key === '/') && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName) && !openId && me) { e.preventDefault(); $('#qin').focus(); } else if (e.key === 'Enter' && e.target.matches('.ev')) { e.target.click(); } });
$('#scrim').addEventListener('click', e => { if (e.target.id === 'scrim') closeSheet(); });
$('#planBtn').onclick = planDay; $('#impBtn').onclick = openImport; $('#gear').onclick = async () => { await loadProfile(); openSheet('_settings'); };
addEventListener('hashchange', () => { const h = location.hash.slice(1); if (VIEWS[h]) { view = h; menuId = null; render(); scrollTo(0, 0); } });
let lastDay = today(); setInterval(() => { if (today() !== lastDay) { lastDay = today(); curPlan = null; render(); } }, 60000);

/* ---------- boot ---------- */
async function loadProfile() { const { data } = await sb.rpc('me'); profile = data || profile || { name: '' }; if (me) people.set(me, profile.name || 'You'); }
function showAuth() {
  $('#app').hidden = true; $('#auth').hidden = false;
  const join = new URLSearchParams(location.search).get('join'); if (join) { localStorage.setItem('chains.join', join); $('#joinNote').hidden = false; }
  $('#phoneForm').hidden = !cfg.phoneAuth;
  const redirectTo = location.origin + '/';
  $('#google').onclick = () => sb.auth.signInWithOAuth({ provider: 'google', options: { redirectTo } });
  $('#emailForm').onsubmit = async e => { e.preventDefault(); const email = e.target.email.value.trim(); const { error } = await sb.auth.signInWithOtp({ email, options: { emailRedirectTo: redirectTo } }); $('#authMsg').textContent = error ? error.message : 'Check your email for a sign-in link.'; };
  $('#phoneForm').onsubmit = async e => {
    e.preventDefault(); const f = e.target;
    if (!f.dataset.sent) { const phone = f.phone.value.replace(/[^\d+]/g, ''); const { error } = await sb.auth.signInWithOtp({ phone }); if (error) { $('#authMsg').textContent = error.message; return; } f.dataset.sent = phone; f.phone.value = ''; f.phone.placeholder = '6-digit code'; f.querySelector('button').textContent = 'Sign in'; $('#authMsg').textContent = 'We sent you a code.'; }
    else { const { error } = await sb.auth.verifyOtp({ phone: f.dataset.sent, token: f.phone.value.trim(), type: 'sms' }); if (error) $('#authMsg').textContent = error.message; }
  };
}
async function start(s) {
  session = s; me = s.user.id;
  $('#auth').hidden = true; $('#app').hidden = false;
  const join = new URLSearchParams(location.search).get('join') || localStorage.getItem('chains.join');
  if (join) { localStorage.removeItem('chains.join'); const { data, error } = await sb.rpc('join_family', { code: join }); history.replaceState(null, '', '/' + location.hash); if (!error) { view = 'family'; setTimeout(() => showToast('You joined ' + data.name), 300); } else setTimeout(() => showToast(error.message), 300); }
  render(); await loadProfile(); await loadAll(); subscribe();
  if (profile && !profile.tz) { /* default set in DB */ }
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone; if (tz && profile?.tz !== tz) sb.from('profiles').update({ tz }).eq('id', me);
}
(async () => {
  try { cfg = await (await fetch('/api/config')).json(); } catch { cfg = {}; }
  if (!cfg.supabaseUrl) { document.body.innerHTML = '<div class="empty" style="margin:40px">The app is not configured yet. Add SUPABASE_URL and SUPABASE_ANON_KEY in Vercel, then redeploy.</div>'; return; }
  sb = createClient(cfg.supabaseUrl, cfg.supabaseAnonKey);
  const { data: { session: s } } = await sb.auth.getSession();
  if (s) start(s); else showAuth();
  sb.auth.onAuthStateChange((ev, s2) => { if (s2) { session = s2; if (!me) start(s2); } });
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
})();
