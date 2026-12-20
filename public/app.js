import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import {
  ds, pd, okDate, addDays, diff, now, daysSince, normStep, cur, ready, snoozed as snz, enter as enter0, log as log0,
  inToday as inToday0, score as score0, parseQuick, fromRow, toRow, newTask, whenOf,
} from './chain.js';

const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const today = () => ds(new Date());
const clone = o => JSON.parse(JSON.stringify(o));
const fmt = s => { if (!okDate(s)) return ''; const n = diff(s, today()); if (n === 0) return 'today'; if (n === 1) return 'tomorrow'; if (n === -1) return 'yesterday'; const d = pd(s); if (n > 1 && n < 7) return d.toLocaleDateString(undefined, { weekday: 'long' }); return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }); };
const ago = n => n <= 0 ? 'today' : n === 1 ? '1 day' : n + ' days';
const snoozed = t => snz(t, today());
const enter = s => enter0(s, today());
const inToday = t => inToday0(t, today()) || (!!curPlan?.top?.includes(t.id) && !t.done && !snz(t, today()));
const isAnytime = t => whenOf(t) === 'anytime' && !inToday(t) && cur(t)?.kind !== 'wait';
const WHEN = [['today', '', 'Today'], ['date', '', 'On a date'], ['anytime', '', 'Anytime']];
const score = t => score0(t, today());
const log = (t, text) => log0(t, text, me);

let sb, cfg, me = null, session = null, profile = null;
let tasks = new Map(), saved = new Set(), families = [], people = new Map();
let expanded = new Set(), openId = null, menuId = null, undo = null, delArm = false, mode = 'loading';
const VIEWS = { home: 'Home', menu: 'Menu', cafe: 'Café', today: 'Today', anytime: 'Anytime', waiting: 'Waiting', upcoming: 'Coming up', family: 'Groups', all: 'All', done: 'Done' };
let view = VIEWS[location.hash.slice(1)] ? location.hash.slice(1) : 'home';
let curPlan = (() => { try { const p = JSON.parse(localStorage.getItem('chains.plan') || 'null'); return p && p.date === today() ? p : null; } catch { return null; } })();

/* ---------- people ---------- */
const mine = t => t.to === me;
const asked = t => t.from === me && t.to !== me;
const others = () => [...people.keys()].filter(i => i !== me);
const nameOf = id => !id ? 'Someone' : id === me ? 'You' : (people.get(id) || 'Someone');
// Who is responsible for a step: its own "who" (a member or any name), else whoever does the task
const whoOf = (t, s) => s?.who || t.to;
const whoLabel = w => people.has(w) ? (w === me ? 'You' : nameOf(w)) : w;
const fullName = w => people.has(w) ? (w === me ? (people.get(me) && people.get(me) !== 'You' ? people.get(me) : 'You') : nameOf(w)) : w;
function avatar(w, extra) {
  const n = fullName(w) || '?', ini = n === 'You' ? 'Me' : n.replace(/[^\p{L}\p{N}\s]/gu, '').split(/\s+/).filter(Boolean).slice(0, 2).map(x => x[0]).join('').toUpperCase() || '?';
  let h = 0; for (const ch of n) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return '<span class="av' + (extra || '') + '" style="--h:' + h + '" title="Responsible: ' + esc(whoLabel(w)) + '" aria-label="Responsible: ' + esc(whoLabel(w)) + '">' + esc(ini) + '</span>';
}
const splitSteps = v => v.split(/\s*(?:>|\n|;)\s*/).map(x => x.trim()).filter(Boolean);
const active = () => [...tasks.values()].filter(t => !t.done && mine(t));
// Waiting: things you're waiting on someone for, plus tasks you asked someone in your group to do
const waitList = () => [...tasks.values()].filter(t => !t.done && ((mine(t) && cur(t)?.kind === 'wait') || asked(t)));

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
let syncText = 'Connecting…';
const setSync = s => { syncText = s; for (const el of document.querySelectorAll('#sync,#sync2')) el.textContent = s; };
function persist(t, silent) { t.touched = now(); tasks.set(t.id, t); if (!silent) { render(); if (openId === t.id) renderSheet(); } queueWrite(t.id); }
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
  if (error) { setSync('Could not load your tasks: ' + error.message); $('#view').innerHTML = '<div class="empty">Could not load your tasks. ' + esc(error.message) + '<br><button class="btn sm" onclick="location.reload()">Try again</button></div>'; return; }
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
  const n = cur(t), nd = t.steps.filter(x => x.done).length, left = t.steps.length - nd;
  if (n) { justDid = { id: t.id, msg: nd + ' of ' + t.steps.length + ' steps done' + (left === 1 ? '. One to go.' : '. Next: ' + n.text) }; setTimeout(() => { if (justDid?.id === t.id) { justDid = null; render(); } }, 6000); render(); }
  const g = goalN(), w = wins(today()).length;
  showToast(w === g ? 'Daily goal met: ' + g + ' steps today' : n ? 'Step done' : 'Step done', true); pulse(t.id);
  if (!n && !t.done) setTimeout(() => openSheet('_n' + t.id), 450); else buddySay(pickLine(w === g ? QUIPS.goal : QUIPS.step));
}
function nudge(t) { act(t, 'Follow-up logged. Reminding you again in 3 days.', x => { const c = cur(x); c.nudges++; c.followUp = addDays(today(), 3); log(x, 'Followed up on: ' + c.text); }); }
function snoozeTo(t, d) { menuId = null; act(t, 'Snoozed until ' + fmt(d), x => { x.snoozeUntil = d; log(x, 'Snoozed until ' + d); }); }
function finish(t) { const before = served().length; serve(t); act(t, 'Finished “' + t.title + '” in ' + t.steps.length + ' step' + (t.steps.length === 1 ? '' : 's'), x => { x.steps.forEach(s => { if (!s.done) { s.done = true; s.doneAt = now(); } }); x.done = true; x.doneAt = now(); log(x, 'Completed'); }); afterServe(before); }
function addNext(t, text) { const parts = splitSteps(text); if (!parts.length) return; act(t, '', x => { parts.forEach((p, i) => { const s = normStep({ text: p[0].toUpperCase() + p.slice(1), kind: /^(wait|await|hear back)/i.test(p) ? 'wait' : 'do' }); x.steps.push(s); if (i === 0) enter(s); log(x, 'Added step: ' + s.text); }); }); showToast(parts.length > 1 ? parts.length + ' steps added. Next up: ' + parts[0] : 'Next up: ' + parts[0], true); pulse(t.id); }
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
  const b = $('#planBtn') || {}; b.textContent = 'Claude is planning…'; b.disabled = true;
  try {
    const r = await api('/api/plan', { today: today(), weekday: new Date().toLocaleDateString('en', { weekday: 'long' }) });
    curPlan = { date: today(), brief: r.brief || '', top: r.top || [], tips: r.tips || {} };
    try { localStorage.setItem('chains.plan', JSON.stringify(curPlan)); } catch {}
    location.hash = 'today'; view = 'today'; render();
  } catch (e) { showToast('Claude could not plan right now: ' + e.message); }
  finally { render(); }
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
let showMore = false, showWins = false, justDid = null;
const goalN = () => { try { return Math.max(1, Math.min(20, +localStorage.getItem('chains.goal') || 5)); } catch { return 5; } };
// Small line icons for the lists
const IC = {
  anytime: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M2 5.5h12v7.5a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1z"/><path d="M3.5 5.5 5 2.5h6l1.5 3"/><path d="M6.5 8.5h3"/></svg>',
  home: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><rect x="2" y="2" width="5" height="5" rx="1.4"/><rect x="9" y="2" width="5" height="5" rx="1.4"/><rect x="2" y="9" width="5" height="5" rx="1.4"/><rect x="9" y="9" width="5" height="5" rx="1.4"/></svg>',
  today: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><rect x="2" y="3" width="12" height="11" rx="2"/><path d="M2 6.5h12M5 1.8v2.4M11 1.8v2.4"/><circle cx="8" cy="10" r="1.3" fill="currentColor" stroke="none"/></svg>',
  waiting: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><circle cx="8" cy="8" r="6"/><path d="M8 4.5V8l2.5 1.5"/></svg>',
  upcoming: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><rect x="2" y="3" width="12" height="11" rx="2"/><path d="M2 6.5h12M5 9.5h2M9 9.5h2M5 12h2"/></svg>',
  family: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><circle cx="5.5" cy="5.5" r="2.2"/><circle cx="11" cy="6.5" r="1.8"/><path d="M1.8 13.5c.5-2.4 2-3.6 3.7-3.6s3.2 1.2 3.7 3.6M9.6 13.5c.3-1.8 1.2-2.8 2.4-2.8 1.2 0 2 .9 2.3 2.8"/></svg>',
  cafe: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"><path d="M2.5 6.5h9v3.2a3.6 3.6 0 0 1-3.6 3.6H6.1a3.6 3.6 0 0 1-3.6-3.6z"/><path d="M11.5 7.5h.9a1.6 1.6 0 0 1 0 3.2h-1.1M5 2.2c-.6.8.6 1.4 0 2.3M8 2.2c-.6.8.6 1.4 0 2.3"/></svg>',
  menu: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><rect x="2.5" y="2.5" width="11" height="11" rx="2.5"/><path d="M6.2 2.5v11M9.8 2.5v11M2.5 6.2h11M2.5 9.8h11"/></svg>',
  all: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M5.5 4h8M5.5 8h8M5.5 12h8"/><circle cx="2.6" cy="4" r=".9" fill="currentColor"/><circle cx="2.6" cy="8" r=".9" fill="currentColor"/><circle cx="2.6" cy="12" r=".9" fill="currentColor"/></svg>',
  done: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><circle cx="8" cy="8" r="6"/><path d="M5.3 8.2l1.9 1.9 3.6-3.8"/></svg>',
};
// Each task gets a soft colour and icon from what it is about, so lists are easy to scan
const CATS = [
  ['Health', 336, /health|doctor|surgery|cataract|therap|dentist|clinic|hospital|medic|eye|gym|blood|test report|physio/i, '<path d="M8 13.5S2.5 10.2 2.5 6.3A2.8 2.8 0 0 1 8 5a2.8 2.8 0 0 1 5.5 1.3C13.5 10.2 8 13.5 8 13.5z"/>', '🫐', 'Berry'],
  ['Travel', 205, /visa|passport|flight|trip|travel|hotel|ticket|holiday|airport/i, '<path d="M2 9.5l12-5-3.5 9-2.2-3.6L2 9.5z"/><path d="M8.3 9.9L14 4.5"/>', '🍊', 'Citrus'],
  ['Money', 26, /pay|bill|payment|bank|invoice|tax|loan|emi|refund|salary|insurance|fee|balance|card/i, '<rect x="2" y="4" width="12" height="8.5" rx="1.8"/><path d="M2 7h12"/><path d="M4.5 10h2.5"/>', '🍁', 'Maple'],
  ['Home', 46, /kitchen|home|house|plumb|repair|clean|furniture|paint|electric|rent|flat|society/i, '<path d="M2.5 7.5L8 3l5.5 4.5V13H2.5z"/><path d="M6.5 13V9.5h3V13"/>', '🧈', 'Butter'],
  ['Shopping', 354, /return|order|buy|amazon|shop|deliver|courier|parcel|headphone/i, '<path d="M3 5h10l-1 8.5H4z"/><path d="M5.8 5V4a2.2 2.2 0 0 1 4.4 0v1"/>', '🍓', 'Strawberry'],
  ['Devices', 165, /dyson|phone|mobile|laptop|wifi|router|app|tv|printer|link|account|password|email/i, '<rect x="4.5" y="1.8" width="7" height="12.4" rx="1.6"/><path d="M7.3 11.8h1.4"/>', '🍫', 'Mint choc'],
  ['Car', 88, /car|garage|tyre|bike|scooter|driving|licen[cs]e|puc/i, '<path d="M2.5 10.5v-2l1.6-3.4h7.8l1.6 3.4v2"/><path d="M2 10.5h12V12H2z"/><circle cx="5" cy="12.5" r="1"/><circle cx="11" cy="12.5" r="1"/>', '🍌', 'Banana'],
  ['People', 272, /call|meet|birthday|papa|daddy|mummy|mom|dad|family|friend|wedding|gift/i, '<circle cx="8" cy="5.5" r="2.5"/><path d="M3 13.5c.6-2.7 2.6-4 5-4s4.4 1.3 5 4"/>', '🍒', 'Cherry'],
];
const OTHER = ['Errand', 36, null, '<circle cx="8" cy="8" r="5.5"/><path d="M8 5.5V8l1.8 1.2"/>', '🍯', 'Honey'];
// Categories are the person's own: they create them, pick one when adding (optional), and filter by them. Nothing is guessed.
let myAreas = [];   // [{n: 'Health', h: 336}]
const AREA_HUES = [336, 205, 26, 152, 272, 46, 354, 88, 190, 300];
const NOCAT = ['No category', 30, null, '<rect x="3" y="3" width="10" height="10" rx="2.5"/><path d="M6.5 3v10M9.5 3v10M3 6.5h10M3 9.5h10"/>', '🍯', 'Plain'];
// a category looks like its closest preset (icon + topping) when the name matches one, else a letter tile
function areaTuple(a) {
  const pre = CATS.find(c => c[0].toLowerCase() === a.n.toLowerCase()) || CATS.find(c => c[2].test(a.n));
  const tops = ['🫐', '🍊', '🍁', '🍓', '🍒', '🧈', '🍌', '🍫'];
  return [a.n, a.h, null, pre ? pre[3] : '<text x="8" y="11.6" text-anchor="middle" font-size="10" font-weight="700" fill="currentColor" stroke="none" font-family="Inter,sans-serif">' + esc(a.n.trim().charAt(0).toUpperCase()) + '</text>', pre ? pre[4] : tops[AREA_HUES.indexOf(a.h) % tops.length] || '🍯', pre ? pre[5] : a.n];
}
const areasT = () => myAreas.map(areaTuple);
function catOf(t) { if (t.area) { const a = myAreas.find(x => x.n === t.area); if (a) return areaTuple(a); } return NOCAT; }
async function loadAreas() { try { const { data } = await sb.from('profiles').select('areas').eq('id', me); const v = data?.[0]?.areas; if (Array.isArray(v)) myAreas = v.filter(a => a && a.n); } catch {} }
/* ---------- People without Waffle: names you hand things to, with an optional WhatsApp number and email ---------- */
let contacts = [];
async function loadContacts() { try { const { data, error } = await sb.from('contacts').select('id,name,phone,email').order('name'); if (!error && data) contacts = data; } catch {} }
const lc = v => String(v || '').trim().toLowerCase();
const contactOf = n => contacts.find(c => lc(c.name) === lc(n));
const isMemberName = n => [...people.keys()].some(i => lc(i === me ? '' : people.get(i)) === lc(n));
const waNum = v => { const p = String(v || '').replace(/[^\d+]/g, ''); return p ? (p.startsWith('+') ? p.slice(1) : p.length === 10 ? '91' + p : p).replace(/\D/g, '') : ''; };
// Everyone outside Waffle you're waiting on: saved people plus names typed on steps
function outsiders() {
  const by = new Map();
  for (const c of contacts) by.set(lc(c.name), { name: c.name, c, items: [] });
  for (const t of tasks.values()) {
    if (t.done || t.from !== me) continue;
    for (const st of t.steps) {
      if (st.done || !st.who || people.has(st.who) || isMemberName(st.who)) continue;
      const k = lc(st.who); if (!by.has(k)) by.set(k, { name: st.who, c: null, items: [] });
      by.get(k).items.push({ t, s: st });
    }
  }
  return [...by.values()].sort((a, b) => b.items.length - a.items.length || a.name.localeCompare(b.name));
}
async function saveContact(c) {
  const row = { name: c.name.trim().slice(0, 60), phone: waNum(c.phone) || null, email: String(c.email || '').trim().slice(0, 120) || null };
  const q = c.id ? sb.from('contacts').update(row).eq('id', c.id).select('id,name,phone,email') : sb.from('contacts').insert(row).select('id,name,phone,email');
  const { data, error } = await q; if (error) { showToast('Could not save: ' + error.message); return null; }
  const saved = data[0]; contacts = [...contacts.filter(x => x.id !== saved.id), saved].sort((a, b) => a.name.localeCompare(b.name)); return saved;
}
async function saveAreas() { const { error } = await sb.from('profiles').update({ areas: myAreas }).eq('id', me); if (error) showToast('Could not save categories: ' + error.message); }
function addArea(name) {
  const n = String(name || '').trim().replace(/^#/, '').slice(0, 24); if (!n) return null;
  const ex = myAreas.find(a => a.n.toLowerCase() === n.toLowerCase()); if (ex) return ex.n;
  const used = new Set(myAreas.map(a => a.h)), h = AREA_HUES.find(x => !used.has(x)) ?? AREA_HUES[myAreas.length % AREA_HUES.length];
  myAreas.push({ n: n.charAt(0).toUpperCase() + n.slice(1), h }); saveAreas(); return myAreas[myAreas.length - 1].n;
}
const catIcon = (t, cls) => { const c = catOf(t); return '<span class="cat' + (cls || '') + '" style="--h:' + c[1] + '" title="' + c[0] + '"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">' + c[3] + '</svg></span>'; };
// A task as a waffle: one square per step. Done squares fill with syrup, the next one glows, a finished waffle gets its topping.
function waffle(t, size, cls) {
  const all = t.steps.length ? t.steps : [{ done: !!t.done }], st = all.slice(-16), n = st.length, c = cur(t);
  const cols = n <= 1 ? 1 : n <= 4 ? 2 : n <= 9 ? 3 : 4, rows = Math.ceil(n / cols), cs = 10, g = 2.6, pad = 3.2;
  const W = pad * 2 + cols * cs + (cols - 1) * g, H = pad * 2 + rows * cs + (rows - 1) * g, nd = t.steps.filter(x => x.done).length;
  let cells = ''; st.forEach((x, i) => { const cx = pad + (i % cols) * (cs + g), cy = pad + Math.floor(i / cols) * (cs + g); cells += '<rect class="p' + (x.done ? ' f' : x === c ? ' c' : '') + '" x="' + cx.toFixed(1) + '" y="' + cy.toFixed(1) + '" width="' + cs + '" height="' + cs + '" rx="2.4"/>'; });
  const top = t.done ? '<span class="wtop">' + topIcon(toppingFor(t)) + '</span>' : '';
  return '<span class="wf' + (t.done ? ' done' : '') + (cls || '') + '" style="--sz:' + size + 'px" aria-label="' + nd + ' of ' + t.steps.length + ' steps done"><svg viewBox="0 0 ' + W.toFixed(1) + ' ' + H.toFixed(1) + '" width="' + size + '" height="' + (size * H / W).toFixed(1) + '"><rect class="b" width="' + W.toFixed(1) + '" height="' + H.toFixed(1) + '" rx="5"/>' + cells + '</svg>' + top + '</span>';
}
// A task's progress as a ring (used in the task's details)
function ring(nd, n, size) {
  const r = 15.5, C = 2 * Math.PI * r, f = n ? nd / n : 0;
  return '<svg class="tring" viewBox="0 0 38 38" width="' + size + '" height="' + size + '" aria-hidden="true"><circle cx="19" cy="19" r="' + r + '" fill="none" stroke="var(--line)" stroke-width="4"/><circle cx="19" cy="19" r="' + r + '" fill="none" stroke="var(--ok)" stroke-width="4" stroke-linecap="round" stroke-dasharray="' + (C * f).toFixed(1) + ' ' + C.toFixed(1) + '" transform="rotate(-90 19 19)"/></svg>';
}
function lastUpdate(t) { const l = [...t.log].reverse().find(l => l.by && l.by !== me); if (!l) return 'hasn’t started yet'; const d = daysSince(l.ts); return 'updated ' + (d < 1 ? 'today' : d === 1 ? 'yesterday' : d + ' days ago'); }
// The chain itself: one segment per step, filled as you go (goal-gradient: progress you can see pulls you forward)
function chainBar(t) {
  const n = t.steps.length; if (n < 2 && !t.steps.some(s => s.done)) return '';
  const nd = t.steps.filter(s => s.done).length;
  return '<span class="chain">' + waffle(t, 18, ' mini') + '<em>' + nd + '/' + n + '</em></span>';
}
// tiny icons for the detail chips
const CI = {
  cal: '<svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.2"><rect x="1.5" y="2.2" width="9" height="8.3" rx="1.6"/><path d="M1.5 4.8h9M4 1v2M8 1v2"/></svg>',
  clock: '<svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.2"><circle cx="6" cy="6" r="4.6"/><path d="M6 3.4V6l1.8 1.1"/></svg>',
  user: '<svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.2"><circle cx="6" cy="4.2" r="2.2"/><path d="M1.8 10.8c.5-2.1 2.2-3.2 4.2-3.2s3.7 1.1 4.2 3.2"/></svg>',
  moon: '<svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.2"><path d="M9.8 7.6A4.3 4.3 0 0 1 4.4 2.2a4.3 4.3 0 1 0 5.4 5.4z"/></svg>',
};
const chip = (cls, ic, txt) => '<span class="chip' + (cls ? ' ' + cls : '') + '">' + (ic ? CI[ic] : '') + esc(txt) + '</span>';
const relDay = (d, T) => { const n = diff(d, T); return n < -1 ? fmt(d) : n === -1 ? 'yesterday' : n === 0 ? 'today' : n === 1 ? 'tomorrow' : fmt(d); };
function subline(t) {
  const T = today(), c = cur(t), bits = [];
  if (t.done) return '<div class="sub">' + chip('', 'cal', 'Finished ' + fmt(ds(new Date(t.doneAt || now())))) + '</div>';
  const mt = t.src?.startsWith('gcal:') && /^(\d\d:\d\d(?:–\d\d:\d\d)?|All day[^·\n]*)/.exec(t.notes || '');
  if (mt) bits.push(chip('cw', 'clock', mt[1]));
  if (whenOf(t) === 'today' && !snoozed(t)) bits.push(chip('cw on', '', 'Today'));
  if (c?.kind === 'wait' && !asked(t)) { const f = c.followUp || T; bits.push(f <= T ? chip('cp on', 'user', c.who ? 'Check with ' + whoLabel(c.who) : 'Follow up now') : chip('cp', 'user', (c.who ? 'Waiting on ' + whoLabel(c.who) : 'Waiting') + ' · follow up ' + relDay(f, T))); }
  if (t.deadline) { const d = diff(t.deadline, T); bits.push(chip(d < 0 ? 'hot' : d <= 1 ? 'cw soon' : 'cw', 'cal', d < 0 ? 'Overdue' : 'Due ' + relDay(t.deadline, T))); }
  if (asked(t)) bits.push(chip('cp', 'user', nameOf(t.to) + ' ' + lastUpdate(t)));
  else if (t.to === me && t.from !== me) bits.push(chip('cp', 'user', 'From ' + nameOf(t.from)));
  if (waDue(t, T)) bits.push('<button class="chip cp on rmdwa" data-act="rmdwa">' + CI.user + 'Send ' + esc((t.remind.name || 'them').split(' ')[0]) + ' a reminder</button>');
  if (snoozed(t)) bits.push(chip('cw', 'moon', 'Back ' + relDay(t.snoozeUntil, T)));
  return bits.length ? '<div class="sub">' + bits.join('') + '</div>' : '';
}
const pcls = t => t.priority === 2 ? ' p1' : t.priority === 1 ? ' p2' : '';
function row(t, opt) {
  const pull = opt && opt.pull;
  const c = cur(t), id = esc(t.id), lastDone = [...t.steps].reverse().find(s => s.done);
  const tip = curPlan?.tips?.[t.id] && !t.done ? '<div class="why">' + esc(curPlan.tips[t.id]) + '</div>' : '';
  let tick, main, extra = '', eye = '';
  // the bold line is always the one thing to do next; the task it belongs to sits above it, with its chain
  const bar = chainBar(t), sub = subSteps(t), split = !t.done && !asked(t) && c && sub.length && !isAuto(t, c);
  if (!t.done) eye = '<div class="eye">' + (split ? '' : catIcon(t)) + '<span>' + esc(t.area ? catOf(t)[0] : '') + '</span>' + bar + '</div>';
  if (t.done) { tick = '<button class="tick done" data-act="reopen" aria-label="Reopen ' + esc(t.title) + '"></button>'; main = esc(t.title) + waffle(t, 22, ' dwf'); }
  else if (asked(t)) { tick = '<span class="tick mine' + pcls(t) + '" aria-hidden="true"></span>'; main = esc(t.title) + (c && !isAuto(t, c) ? '<ol class="subs"><li class="sc"><i class="mk"></i><span>' + esc(c.text) + '</span></li></ol>' : ''); }
  else if (!c) {
    tick = '<span class="tick ask-on' + pcls(t) + '" aria-hidden="true"></span>'; main = esc(t.title);
    extra = '<div class="ask">' + nextChoices(t) + '</div>';
  }
  else {
    const tb = cls => '<button class="tick' + cls + pcls(t) + (c.kind === 'wait' ? ' wait' : '') + '" data-act="done" title="' + (c.kind === 'wait' ? 'Heard back' : 'Mark this step done') + '" aria-label="' + (c.kind === 'wait' ? 'Heard back' : 'Done') + ': ' + esc(c.text) + '"></button>';
    // One title, with its steps listed under it: the circle sits on the step you're on
    if (split) { tick = '<span class="rico">' + catIcon(t) + '</span>'; main = esc(t.title); extra = ''; return rowWrap(t, opt, tick, eye, main + subList(t, sub, c, tb(' sm')), tip, pull, extra, c); }
    tick = tb(''); main = esc(t.title) + (sub.some(s => !s.done) ? subList(t, sub, c, '') : '');
  }
  return rowWrap(t, opt, tick, eye, main, tip, pull, extra, c);
}
// Anytime rows: a clear "Reschedule" button that opens Today or a date
let reschId = null;
const CALI = '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15" rx="3" fill="none" stroke="currentColor" stroke-width="2"/><path d="M3.5 10h17M8 3v4M16 3v4" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
function reschBox(t) {
  const open = reschId === t.id;
  return '<div class="rsw"><button class="resch' + (open ? ' open' : '') + '" data-act="resch" aria-expanded="' + open + '">' + CALI + '<span>Reschedule</span><i aria-hidden="true">' + (open ? '▴' : '▾') + '</i></button>' +
    (open ? '<div class="rsm"><button class="rso" data-act="when" data-w="today">Today</button><label class="rso">Pick a date<input type="date" data-act="rsd" min="' + today() + '" aria-label="Pick a date"></label></div>' : '') + '</div>';
}
function rowWrap(t, opt, tick, eye, main, tip, pull, extra, c) {
  const id = esc(t.id), cel = justDid?.id === t.id ? '<div class="celebrate">' + esc(justDid.msg) + '</div>' : '';
  const i = main.indexOf('<ol class="subs"'), head = i < 0 ? main : main.slice(0, i), list = i < 0 ? '' : main.slice(i);
  return '<div class="row' + (t.done ? ' fin' : '') + (list ? ' hasubs' : '') + '" data-card="' + id + '" data-id="' + id + '">' + tick + '<div class="main" data-act="open">' + eye + '<div class="ttl">' + head + '</div>' + list + subline(t) + tip + (pull ? reschBox(t) : '') + '</div><span class="rt">' + (t.done ? '' : (w => avatar(w) + '<span class="avn">' + esc(whoLabel(w).replace(/\s*\(.*\)$/, '')) + '</span>')(c ? whoOf(t, c) : t.to)) + '<button class="chev" data-act="open" aria-label="Details" tabindex="-1">›</button></span>' + extra + cel + '</div>';
}
// A one-line task keeps a hidden first step with the same words as its title. It isn't listed as a sub-step.
const isAuto = (t, s) => !!s && (s.auto || String(s.text).trim().toLowerCase() === String(t.title).trim().toLowerCase());
const subSteps = t => t.steps.filter(s => !isAuto(t, s));
// Under the title: the last step done, the one you're on (with its circle), and what's queued after it
function subList(t, sub, c, tick) {
  const done = sub.filter(s => s.done), ci = sub.indexOf(c), after = (ci < 0 ? sub : sub.slice(ci + 1)).filter(s => !s.done);
  const li = (cls, mk, txt) => '<li class="' + cls + '">' + mk + '<span>' + txt + '</span></li>';
  let h = '';
  if (done.length > 1) h += li('sd smore', '<i class="mk">✓</i>', done.length - 1 + ' earlier step' + (done.length > 2 ? 's' : '') + ' done');
  if (done.length) h += li('sd', '<i class="mk">✓</i>', esc(done[done.length - 1].text));
  if (ci >= 0) h += li('sc' + (c.kind === 'wait' ? ' wt' : ''), tick, esc(c.text));
  after.slice(0, 2).forEach(s => { h += li('sn', '<i class="mk"></i>', esc(s.text)); });
  if (after.length > 2) h += li('sn smore', '<i class="mk"></i>', '+' + (after.length - 2) + ' more');
  return '<ol class="subs">' + h + '</ol>';
}
const empty = (h, p) => '<div class="empty"><span class="ewf" aria-hidden="true"></span><strong>' + h + '</strong>' + p + '</div>';
function doneToday() {
  const w = wins(today()); if (!w.length) return '';
  const head = '<button class="wins" data-act="wins" aria-expanded="' + showWins + '"><span class="wck">✓</span><b>' + w.length + ' step' + (w.length > 1 ? 's' : '') + ' done today</b><span class="wmore">' + (showWins ? 'Hide' : 'See them') + '</span></button>';
  return head + (showWins ? '<div class="card">' + w.slice().reverse().map(({ t, s }) => '<div class="win" data-id="' + esc(t.id) + '" data-act="open"><s>' + esc(s.text) + '</s>' + (s.text !== t.title ? '<small>' + esc(t.title) + '</small>' : '') + '</div>').join('') + '</div>' : '');
}
function renderToday() {
  const list = ranked(active().filter(inToday)), pl = plate('');
  if (!showWins) showWins = true;
  if (!list.length) { const anyAct = active().length, n = wins(today()).length; return pl + doneToday() + empty(anyAct ? (n ? 'You’re done for today' : 'Nothing needs you today') : 'Start with one task', anyAct ? 'Everything else is waiting on someone or set for a later day.' : 'Type it above as one line. When you tick it, I’ll ask if there’s a next step.') + doneToday(); }
  const first = list.slice(0, 3), rest = list.slice(3);
  let seen = true; try { seen = !!localStorage.getItem('chains.hint'); } catch {}
  const hint = seen ? '' : '<div class="hint"><span class="tick demo"></span><span>Tap the circle when you’ve done a step. I’ll ask what comes next. Tap a task for its details.</span><button class="lnk quiet" data-act="hint" aria-label="Dismiss tip">Got it</button></div>';
  return pl + '<h2>Focus <small>' + (curPlan?.top?.length ? 'Claude’s pick' : 'top ' + first.length + ' of ' + list.length) + '</small><button class="lnk" data-act="plan" id="planBtn">✦ ' + (curPlan ? 'Re-plan' : 'Plan with Claude') + '</button></h2>' + hint + '<div class="list card">' + first.map(row).join('') +
    (rest.length && !showMore ? '<button class="more" data-act="more">+ ' + rest.length + ' more for today</button>' : '') + '</div>' +
    (rest.length && showMore ? '<h2>Also today <small>' + rest.length + '</small><button class="lnk quiet" data-act="more">Hide</button></h2><div class="list card">' + rest.map(row).join('') + '</div>' : '') + doneToday();
}
function renderAnytime() {
  const list = active().filter(isAnytime).sort((a, b) => score(b) - score(a));
  return list.length ? '<h2>Anytime <small>no date, no rush. Reschedule one when you’re ready</small></h2><div class="list card">' + list.map(t => row(t, { pull: true })).join('') + '</div>' : empty('Your anytime list is empty', 'Tasks without a date land here, so Today only shows what really needs today.');
}
function renderWaiting() { const list = waitList().sort((a, b) => (cur(a)?.followUp || '9').localeCompare(cur(b)?.followUp || '9')); return list.length ? '<h2>Waiting on others <small>by follow-up date</small></h2><div class="list card">' + list.map(row).join('') + '</div>' : empty('Nobody to chase', 'When a step is waiting on someone, it rests here until its follow-up day.'); }
function renderUpcoming() {
  const T = today(), end = addDays(T, 30), ev = {}; const add = (d, k, txt, id) => { if (d > T && d <= end) (ev[d] = ev[d] || []).push({ k, txt, id }); };
  for (const t of active()) { const c = cur(t); if (c?.kind === 'wait' && c.followUp) add(c.followUp, 'follow up', t.title, t.id); if (t.deadline) add(t.deadline, 'due', t.title, t.id); if (t.snoozeUntil) add(t.snoozeUntil, 'back on list', t.title, t.id); }
  const days = Object.keys(ev).sort();
  return days.length ? '<h2>Next 30 days</h2>' + days.map(d => '<div class="day"><div class="dl">' + esc(pd(d).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })) + '<small>' + esc(diff(d, T) === 1 ? 'Tomorrow' : pd(d).toLocaleDateString(undefined, { weekday: 'long' })) + '</small></div><div>' + ev[d].map(e => '<div class="ev" data-id="' + esc(e.id) + '" data-act="open" role="button" tabindex="0">' + esc(e.txt) + ' <small>· ' + e.k + '</small></div>').join('') + '</div></div>').join('') : empty('A clear month', 'Deadlines, follow-ups and snoozed tasks show here by date.');
}
function renderAll() { const list = active().sort((a, b) => score(b) - score(a)); return list.length ? '<h2>All open tasks <small>' + list.length + ', most pressing first</small></h2><div class="list card">' + list.map(row).join('') + '</div>' : empty('No open tasks', 'Add one above.'); }
function renderDone() {
  const list = [...tasks.values()].filter(t => t.done && mine(t)).sort((a, b) => (b.doneAt || 0) - (a.doneAt || 0));
  const steps = list.reduce((n, t) => n + t.steps.length, 0);
  return list.length ? '<h2>Finished <small>' + list.length + ' task' + (list.length > 1 ? 's' : '') + ', ' + steps + ' steps</small></h2><div class="list card">' + list.map(row).join('') + '</div>' : empty('Nothing finished yet', 'Finished tasks collect here, with every step you took.');
}
const inviteUrl = f => location.origin + '/?join=' + f.invite_code;
// Groups: each group of people (family, flatmates, work…) has its own invite link. Tasks you ask of a member,
// or they ask of you, show under every group you share with them, for both of you.
let grpEdit = null;
function renderFamily() {
  const shared = [...tasks.values()].filter(t => !t.done && t.from !== t.to && (t.from === me || t.to === me));
  const other = t => t.from === me ? t.to : t.from;
  const newForm = '<form class="grpnew" data-form="fam"><input name="s" placeholder="New group, e.g. Family, Flatmates, Work" maxlength="40" aria-label="New group name"><button class="btn sm go" type="submit">Create group</button></form>';
  const ppl = peopleCard();
  if (!families.length) return ppl + '<div class="grpintro"><b>Share tasks with the people you do things with.</b><span>Make a group, send its invite link, and once they join you can ask each other to do things. You both see every step.</span></div>' + newForm;
  const cards = families.map(f => {
    const mem = f.members.filter(i => i !== me), list = shared.filter(t => mem.includes(other(t)));
    const byMe = list.filter(t => t.from === me), forMe = list.filter(t => t.to === me);
    const head = grpEdit === f.id
      ? '<form class="grpren" data-form="grpren" data-fid="' + esc(f.id) + '"><input name="s" value="' + esc(f.name) + '" maxlength="40" aria-label="Group name"><button class="btn sm" type="submit">Save</button><button class="btn sm ghost danger" type="button" data-act="gleave" data-fid="' + esc(f.id) + '">Leave group</button></form>'
      : '<div class="grph"><div><h3>' + esc(f.name) + '</h3><div class="grpm">' + f.members.map(i => avatar(i, ' sm')).join('') + '<span>' + esc(f.members.map(i => i === me ? 'You' : nameOf(i)).join(', ')) + '</span></div></div><div class="grpa"><button class="pill" data-act="share" data-fid="' + esc(f.id) + '">Invite</button><button class="chev" data-act="gedit" data-fid="' + esc(f.id) + '" aria-label="Rename or leave ' + esc(f.name) + '">⋯</button></div></div>';
    const sec = (h, l) => l.length ? '<h4>' + h + ' <small>' + l.length + '</small></h4><div class="list">' + l.map(row).join('') + '</div>' : '';
    const body = !mem.length ? '<p class="meta grpe">Just you so far. Tap Invite and send the link.</p>'
      : list.length ? sec('Waiting on them', byMe) + sec('Asked of you', forMe)
      : '<p class="meta grpe">Nothing shared yet. When you add a task, choose <b>Someone else</b> and pick ' + esc(nameOf(mem[0])) + '.</p>';
    return '<section class="grp card">' + head + body + '</section>';
  }).join('');
  return ppl + cards + newForm;
}
function peopleCard() {
  const P = outsiders(), T = today();
  const line = o => { const nx = o.items.map(i => i.s.followUp || i.s.at).filter(Boolean).sort()[0]; return o.items.length ? o.items.length + ' open' + (nx ? ' · ' + (nx < T ? 'overdue ' : 'check in ') + fmt(nx) : '') : 'Nothing open'; };
  return '<section class="grp card ppl"><div class="grph"><div><h3>People</h3><div class="meta">No Waffle account needed. See what each person owes you and remind them on WhatsApp.</div></div></div>' +
    (P.length ? '<div class="plist">' + P.map(o => '<button class="prow2" data-act="person" data-n="' + esc(o.name) + '">' + avatar(o.name, ' sm') + '<span><b>' + esc(o.name) + '</b><small>' + esc(line(o)) + '</small></span>' + (o.c?.phone ? '<i class="wa">WhatsApp</i>' : '') + '<em>›</em></button>').join('') + '</div>' : '') +
    '<form class="grpnew" data-form="pnew"><input name="s" placeholder="Add a person, e.g. Shreyas" maxlength="60" aria-label="New person"><button class="btn sm" type="submit">Add</button></form></section>';
}
// One person's page: their open steps across your tasks, their number, one-tap WhatsApp
function renderPersonSheet() {
  const name = openId.slice(3), o = outsiders().find(x => lc(x.name) === lc(name)) || { name, c: contactOf(name), items: [] }, c = o.c || {}, T = today();
  const items = o.items.sort((a, b) => (a.s.followUp || a.s.at || '9') < (b.s.followUp || b.s.at || '9') ? -1 : 1);
  $('#sheet').innerHTML = '<div class="hd"><span class="meta">Person</span><button class="btn sm ghost" data-act="close">Close</button></div>' +
    '<div class="phead">' + avatar(o.name, '') + '<div><h3>' + esc(o.name) + '</h3><span class="meta">' + (items.length ? items.length + ' open with them' : 'Nothing open with them') + '</span></div></div>' +
    (items.length ? '<div class="list card pitems">' + items.map(({ t, s: st }) => { const d = st.followUp || st.at; return '<button class="pit" data-act="popen" data-tid="' + esc(t.id) + '"><span><b>' + esc(st.text) + '</b>' + (st.text !== t.title ? '<small>' + esc(t.title) + '</small>' : '') + '</span>' + (d ? '<i class="' + (d < T ? 'late' : '') + '">' + esc((d < T ? 'overdue ' : '') + fmt(d)) + '</i>' : '') + '<em>›</em></button>'; }).join('') + '</div>' : '') +
    (c.phone && items.length ? '<button class="btn go pwa" data-act="pwa" data-n="' + esc(o.name) + '">Send them a reminder on WhatsApp</button>' : '') +
    '<form class="pform" data-form="person" data-n="' + esc(o.name) + '"><label><span>Name</span><input name="name" value="' + esc(o.name) + '" maxlength="60" required></label><label><span>WhatsApp number</span><input name="phone" type="tel" value="' + esc(c.phone ? '+' + c.phone : '') + '" placeholder="+91 98xxx xxxxx" data-nomic="1" autocomplete="off"></label><label><span>Email</span><input name="email" type="email" value="' + esc(c.email || '') + '" placeholder="name@gmail.com" data-nomic="1" autocomplete="off"></label><div class="acts"><button class="btn" type="submit">' + (c.id ? 'Save' : 'Save person') + '</button>' + (c.id ? '<button class="btn ghost danger" type="button" data-act="pdel" data-n="' + esc(o.name) + '">' + (delArm ? 'Tap again to remove' : 'Remove') + '</button>' : '') + '</div></form>' +
    '<p class="meta">To give them something, open a task and type their name under Who, or on any step.</p>';
}
async function personSave(f) {
  const old = f.dataset.n, fd = new FormData(f), name = String(fd.get('name') || '').trim(); if (!name) return;
  const c = contactOf(old), saved = await saveContact({ id: c?.id, name, phone: fd.get('phone'), email: fd.get('email') }); if (!saved) return;
  if (lc(old) !== lc(name) || old !== name) for (const t of [...tasks.values()]) if (t.from === me && t.steps.some(st => lc(st.who) === lc(old))) act(t, '', x => { x.steps.forEach(st => { if (lc(st.who) === lc(old)) st.who = name; }); });
  openId = '_p:' + name; renderSheet(); render(); showToast('Saved ' + name);
}
function personWa(name) {
  const o = outsiders().find(x => lc(x.name) === lc(name)); if (!o?.c?.phone) return;
  const txt = 'Hi ' + o.name.split(' ')[0] + ', a quick reminder about:\n' + o.items.map(({ t, s: st }) => '• ' + st.text + (st.text !== t.title ? ' (' + t.title + ')' : '')).join('\n');
  window.open('https://wa.me/' + o.c.phone + '?text=' + encodeURIComponent(txt), '_blank', 'noopener');
  for (const { t, s: st } of o.items) act(t, '', x => { const y = x.steps.find(z => z.id === st.id); if (y) { y.nudges = (y.nudges || 0) + 1; if (y.kind === 'wait') y.followUp = addDays(today(), 3); } log(x, 'Reminded ' + o.name + ' on WhatsApp'); });
}
// Daily goal ring: a small, reachable target (default 5 steps) instead of an endless list
function goalRing(n, g) {
  const r = 14, C = 2 * Math.PI * r, f = Math.min(1, n / g);
  return '<svg viewBox="0 0 34 34" aria-hidden="true"><circle cx="17" cy="17" r="' + r + '" fill="none" stroke="var(--line)" stroke-width="3.5"/><circle cx="17" cy="17" r="' + r + '" fill="none" stroke="' + (f >= 1 ? 'var(--ok)' : 'var(--acc)') + '" stroke-width="3.5" stroke-linecap="round" stroke-dasharray="' + (C * f).toFixed(1) + ' ' + C.toFixed(1) + '" transform="rotate(-90 17 17)"/></svg>';
}
function render() {
  if (!me) return;
  const T = today();
  $('#date').textContent = new Date().toLocaleDateString(undefined, view === 'home' ? { day: 'numeric', month: 'long' } : { weekday: 'long', day: 'numeric', month: 'long' });
  const act = active(), td = act.filter(inToday), wt = waitList();
  const famN = [...tasks.values()].filter(t => t.to === me && t.from !== me && !t.done).length;
  const qf = $('#qfor'), op = others(), qv = qf.value;
  qf.innerHTML = '<option value="">For me</option>' + op.map(i => '<option value="' + esc(i) + '">Ask ' + esc(nameOf(i)) + '</option>').join(''); qf.value = op.includes(qv) ? qv : '';
  const typing = !!$('#qin').value.trim(); qf.hidden = true; $('#qbtn').hidden = !typing;
  const lists = { home: ['Home', ''], today: ['Today', td.length], anytime: ['Anytime', act.filter(isAnytime).length], waiting: ['Waiting', wt.length], upcoming: ['Coming up', ''], menu: ['Menu', ''], cafe: ['Café', ''], family: ['Groups', famN], all: ['All tasks', act.length], done: ['Done', ''] };
  $('#tabs').innerHTML = Object.entries(lists).map(([k, [v, n]]) => '<a href="#' + k + '" class="' + (k === view ? 'on' : '') + '"' + (k === view ? ' aria-current="page"' : '') + '><i>' + IC[k] + '</i>' + v + (n ? '<span>' + n + '</span>' : '') + '</a>').join('');
  // Phones: four tabs plus More, which holds everything the laptop sidebar has
  const moreOn = ['today', 'anytime', 'waiting', 'upcoming', 'all', 'done'].includes(view);
  $('#btabs').innerHTML = ['home', 'menu', 'cafe', 'family'].map(k => '<a href="#' + k + '" class="' + (k === view ? 'on' : '') + '"><i>' + IC[k] + '</i>' + lists[k][0] + (lists[k][1] ? '<b>' + lists[k][1] + '</b>' : '') + '</a>').join('') +
    '<button type="button" class="' + (moreOn ? 'on' : '') + '" data-act="mtab"><i>' + MOREI + '</i>More</button>';
  moreLists = lists;
  $('#sfoot').innerHTML = '<button class="lnk" data-act="import">Bring in bills</button><span class="lnk" id="sync2">' + esc(syncText) + '</span>';
  $('.foot').innerHTML = '<a class="lnk" href="#done">Done</a><button class="lnk" data-act="import">Bring in bills</button><span id="sync">' + esc(syncText) + '</span>';
  $('#vt').textContent = view === 'home' ? new Date().toLocaleDateString(undefined, { weekday: 'long' }) : VIEWS[view];
  $('#qa').hidden = !addOpen; if (!addOpen) $('#parse').hidden = true; $('#addBtn').setAttribute('aria-expanded', addOpen); $('#addBtn').classList.toggle('on', addOpen);
  const hr = new Date().getHours(), fn = /^you$/i.test(profile?.name || '') ? '' : (profile?.name || '').split(' ')[0];
  document.body.dataset.view = view;
  $('#hello').innerHTML = view !== 'home' ? '<a href="#home" class="back">‹ Home</a>' : '';
  if (0) $('#hello').textContent = view === 'today' ? (hr < 12 ? 'Good morning' : hr < 17 ? 'Good afternoon' : 'Good evening') + (fn ? ', ' + fn : '') : '';
  if (mode === 'loading') { $('#view').innerHTML = '<div class="empty">Loading…</div>'; return; }
  // progress: today's goal ring + a forgiving 7-day strip (no streaks to lose)
  const w = wins(T).length, g = goalN(), gl = $('#goal');
  gl.hidden = view !== 'home'; gl.innerHTML = servedChip();
  renderBuddy(); buddyBites();
  const days = []; for (let i = 6; i >= 0; i--) { const d = addDays(T, -i); days.push({ d, on: wins(d).length > 0 }); }
  const active7 = days.filter(x => x.on).length, wk = $('#week');
  wk.hidden = view !== 'today' || !tasks.size;
  wk.innerHTML = '<span class="days">' + days.map(x => '<span class="d' + (x.on ? ' on' : '') + (x.d === T ? ' now' : '') + '" title="' + x.d + '"><i></i>' + esc(pd(x.d).toLocaleDateString(undefined, { weekday: 'narrow' })) + '</span>').join('') + '</span><span>' + (active7 ? 'Active ' + active7 + ' of the last 7 days' : 'One step today starts your week') + '</span>';
  const p = $('#plan'); if (curPlan?.brief && view === 'today') { p.hidden = false; p.innerHTML = '<b>Today’s plan.</b> ' + esc(curPlan.brief); } else p.hidden = true;
  const qa = $('#qa'), pz = $('#parse'), hadF = document.activeElement === $('#qin'); if (qa.parentNode !== $('.wrap')) { $('.wrap').insertBefore(qa, $('#plan')); $('.wrap').insertBefore(pz, $('#plan')); }
  document.querySelector('main.wrap')?.classList.toggle('wide', view === 'home');
  $('#view').innerHTML = { home: renderHome, today: renderToday, anytime: renderAnytime, waiting: renderWaiting, upcoming: renderUpcoming, menu: renderMenu, cafe: renderCafe, family: renderFamily, all: renderAll, done: renderDone }[view]();
  if (view === 'home' && $('#view .hero2')) { $('#view .hero2').after(qa, pz); if (hadF) $('#qin').focus(); }
}
/* ---------- Home: one glance at everything, tap through ---------- */
const TILES = [
  { k: 'today', short: 'Today', label: 'Today', sub: 'urgent or due', h: 12, icon: IC.today },
  { k: 'upcoming', short: 'Dated', label: 'Coming up', sub: 'on a date', h: 205, icon: IC.upcoming },
  { k: 'anytime', short: 'Anytime', label: 'Anytime', sub: 'no rush', h: 152, icon: IC.anytime },
  { k: 'waiting', short: 'Waiting', label: 'Waiting on others', sub: '', h: 38, icon: IC.waiting },
];
function tileItems(k) {
  const T = today(), act = active();
  if (k === 'today') return ranked(act.filter(t => inToday(t) && cur(t)?.kind !== 'wait')).map(t => cur(t)?.text || t.title);
  if (k === 'anytime') return act.filter(isAnytime).sort((a, b) => score(b) - score(a)).map(t => t.title);
  if (k === 'waiting') return waitList().map(t => asked(t) ? nameOf(t.to) + ': ' + t.title : cur(t)?.who ? whoLabel(cur(t).who) + ': ' + t.title : t.title);
  return act.filter(t => t.deadline && t.deadline > T).sort((a, b) => a.deadline.localeCompare(b.deadline)).map(t => relDay(t.deadline, T).replace(/^./, c => c.toUpperCase()) + ' · ' + t.title);
}

function renderHome() {
  const act = active();
  let i = 0; const rise = () => ' style="--i:' + (i++) + '"';
  // counts, small, tucked into the corner
  const minis = '<nav class="minis" aria-label="Lists">' + TILES.map(x => '<a class="mini" href="#' + x.k + '" title="' + x.label + '"><b>' + tileItems(x.k).length + '</b><span>' + x.short + '</span></a>').join('') + '</nav>';
  // 3. habits as waffle stacks, 4. what's in the oven
  const chains = act.slice().sort((a, b) => score(b) - score(a)).slice(0, 12);
  const cards = chains.length ? '<h3 class="sh rise"' + rise() + '>In the oven <a href="#all">All ' + act.length + '</a></h3><div class="chains rise"' + rise() + '>' + chains.map(t => { const n = t.steps.length, nd = t.steps.filter(x => x.done).length; return '<button class="ccard" data-id="' + esc(t.id) + '" data-act="open" style="--h:' + catOf(t)[1] + '"><span class="ctop">' + waffle(t, 46) + '<em class="cnt">' + nd + '/' + n + '</em></span><span class="ctitle">' + esc(t.title) + '</span></button>'; }).join('') + '</div>' : '';
  if (!isWide()) return minis + plate(rise(), true) + brunchCard(false) + renderHabits() + cards;
  // Wide screens: calm two columns. Counts already sit in the sidebar. In the oven is a slim list, habits are one line each.
  const oven = chains.length ? '<h3 class="sh">In the oven <a href="#all">All ' + act.length + '</a></h3><div class="oven">' + chains.slice(0, 5).map(t => { const n = t.steps.length, nd = t.steps.filter(x => x.done).length, c = cur(t); return '<div class="ovr" data-id="' + esc(t.id) + '" data-act="open" role="button" tabindex="0"><div class="ovt"><b>' + esc(t.title) + '</b>' + (c && !isAuto(t, c) ? '<span>' + esc(c.text) + '</span>' : '') + '</div><div class="ovp"><i style="width:' + Math.round(nd / Math.max(1, n) * 100) + '%"></i></div><em>' + nd + '/' + n + '</em></div>'; }).join('') + '</div>' : '';
  return '<div class="hgrid"><div class="hcol">' + plate('', true) + brunchCard(false) + habitsSlim() + '</div><div class="hcol">' + oven + '</div></div>';
}
const isWide = () => matchMedia('(min-width:1100px)').matches;
matchMedia('(min-width:1100px)').addEventListener?.('change', () => { if (view === 'home') render(); });
function habitsSlim() {
  const T = today(), list = [...habits.values()].filter(h => !h.archived).sort((a, b) => a.created_at < b.created_at ? -1 : 1);
  if (!list.length) return '<h3 class="sh">Habits <button class="hadd" data-act="h-new">＋ New</button></h3><button class="hempty" data-act="h-new">Add a habit you want to keep. Each day you do it fills a pocket with honey.</button>';
  return '<h3 class="sh">Habits <span class="shs">this week</span><button class="hadd" data-act="h-new">＋ New</button></h3><div class="hslim">' + list.map(h => {
    const s = hStats(h, T), hot = s.streak >= 2;
    return '<div class="hsl' + (s.doneToday ? ' today' : '') + '" data-hid="' + esc(h.id) + '"><button class="hsn" data-act="h-open" title="Open month view"><b>' + esc(h.title) + '</b><small>' + (hot ? s.streak + '-' + s.unit + ' streak' : s.wk + ' of ' + s.goal + ' this week') + '</small></button>' + waffleGrid(h, T, 1) +
      '<button class="hsck' + (s.doneToday ? ' on' : '') + '" data-act="h-tick" aria-pressed="' + s.doneToday + '" aria-label="' + esc(h.title) + ': ' + (s.doneToday ? 'undo today' : 'done today') + '"><svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="M6 12.5l4 4 8-9" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg></button></div>';
  }).join('') + '</div>';
}

// Today's plate: one waffle for the whole day. Done squares are syruped (with that task's topping on the plate),
// empty squares are what's still to do today. Tap it to see the day in full.
const todayTodo = () => ranked(active().filter(t => inToday(t) && cur(t)?.kind !== 'wait'));
function plate(r, link) {
  const w = wins(today()), todo = todayTodo(), next = todo.find(t => cur(t)), nc = next && cur(next);
  const tops = w.slice(-14).map(({ t }, i) => { const a = i * 2.39996, rr = 24 + (i % 3) * 9; return '<i style="--x:' + (Math.cos(a) * rr).toFixed(1) + '%;--y:' + (Math.sin(a) * rr * .8).toFixed(1) + '%;--d:' + i * 60 + 'ms">' + topIcon(toppingFor(t)) + '</i>'; }).join('');
  const total = w.length + todo.length, sq = Math.min(16, Math.max(4, total)), cols = Math.ceil(Math.sqrt(sq));
  const cells = Array.from({ length: sq }, (_, i) => '<b class="' + (i < w.length ? 'f' : i === w.length && todo.length ? 'c' : i < total ? 't' : '') + '"></b>').join('');
  const status = !total ? 'Nothing on it yet' : !todo.length ? 'All done for today' : w.length + ' done · ' + todo.length + ' to go';
  const go = link ? ' data-act="go-today" role="link" tabindex="0" aria-label="See everything for today"' : '';
  const nx3 = nc ? '<div class="pnext" data-id="' + esc(next.id) + '"><button class="tick' + pcls(next) + '" data-act="done" aria-label="Done: ' + esc(nc.text) + '"></button><span class="pnt" data-act="open"><small>Next' + (todo.length > 1 ? ' · then ' + (todo.length - 1) + ' more' : '') + '</small><span>' + esc(nc.text) + '</span>' + (isAuto(next, nc) ? '' : '<em class="pof">' + esc(next.title) + '</em>') + '</span></div>' : '<div class="pnext none">' + (total ? 'Plate’s clear. Nice.' : 'Mark a task for Today and it lands here.') + '</div>';
  return '<section class="plate3 rise"' + r + '><span class="pl"' + go + '><span class="pw" style="--c:' + cols + '">' + cells + '</span><span class="pt">' + tops + '</span></span><div class="pbody"><div class="ptop"' + go + '><b>Today’s plate</b><span>' + status + '</span>' + (link ? '<span class="pgo" aria-hidden="true">›</span>' : '') + '</div>' + nx3 + '</div></section>';
}
/* ---------- Daily habits: tick once a day, see how often you showed up ---------- */
let habits = new Map(), hMonth = null;
const EMOJI = ['🏋️', '🏃', '🧘', '📖', '💧', '🥗', '😴', '✍️', '🎸', '🌿', '💊', '📵'];
const HUES = [12, 38, 152, 205, 265, 320];
const hHue = h => HUES[[...h.title].reduce((a, c) => a + c.charCodeAt(0), 0) % HUES.length];
const weekStart = T => { const d = pd(T), w = (d.getDay() + 6) % 7; return addDays(T, -w); }; // Monday
function hStats(h, T) {
  const set = new Set(h.days), week = []; for (let i = 6; i >= 0; i--) week.push(addDays(T, -i)); // the last 7 days, so the strip is never empty on a Monday
  const ws0 = weekStart(T); let wk = 0; for (let i = 0; i < 7; i++) if (set.has(addDays(ws0, i))) wk++; // this calendar week, Mon to Sun, same as the waffle
  let run = 0, d = set.has(T) ? T : addDays(T, -1); while (set.has(d)) { run++; d = addDays(d, -1); }
  const sorted = [...set].sort(); let best = 0, r = 0, prev = null; for (const x of sorted) { r = prev && addDays(prev, 1) === x ? r + 1 : 1; best = Math.max(best, r); prev = x; }
  const m = T.slice(0, 7), month = sorted.filter(x => x.startsWith(m)).length;
  // streak: days in a row for daily habits, weeks in a row at goal for the rest. Today (or this week) not done yet never breaks it.
  let streak = run, unit = 'day';
  if (h.per_week < 7) { unit = 'week'; streak = 0; let w = weekStart(T); const met = ws => { let n = 0; for (let i = 0; i < 7; i++) if (set.has(addDays(ws, i))) n++; return n >= h.per_week; };
    if (!met(w)) w = addDays(w, -7); while (met(w) && streak < 520) { streak++; w = addDays(w, -7); } }
  return { set, week, wk, run, best, month, total: set.size, doneToday: set.has(T), goal: h.per_week, streak, unit };
}
function hLine(h, s) {
  const n = s.wk, times = n === 1 ? 'once' : n === 2 ? 'twice' : n + ' times';
  if (n >= s.goal) return s.goal === 7 ? 'Every day this week 🎉' : times.charAt(0).toUpperCase() + times.slice(1) + ' this week · goal hit 🎉';
  if (s.goal === 7 && s.run >= 2) return s.run + '-day streak';
  if (!n) return s.goal === 7 ? 'Every day' : s.goal + '× a week';
  const left = s.goal - n; return times.charAt(0).toUpperCase() + times.slice(1) + ' this week' + (left === 1 ? ' · one more to go' : ' · ' + left + ' to go');
}
function habitRow(h, T) {
  const s = hStats(h, T), wd = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
  return '<div class="habit" style="--h:' + hHue(h) + '" data-hid="' + esc(h.id) + '"><button class="hemo" data-act="h-open" aria-label="Open ' + esc(h.title) + '">' + esc(h.emoji) + '</button><div class="hmain" data-act="h-open"><div class="htitle">' + esc(h.title) + '</div><div class="hline">' + esc(hLine(h, s)) + '</div><div class="hweek">' + s.week.map(d => '<span class="hdy' + (s.set.has(d) ? ' on' : '') + (d === T ? ' now' : '') + (d > T ? ' fut' : '') + '" title="' + d + '"><i></i>' + pd(d).toLocaleDateString(undefined, { weekday: 'narrow' }) + '</span>').join('') + '</div></div><button class="htick' + (s.doneToday ? ' on' : '') + '" data-act="h-tick" aria-pressed="' + s.doneToday + '" aria-label="' + (s.doneToday ? 'Undo today' : 'Done today') + ': ' + esc(h.title) + '"><svg viewBox="0 0 24 24"><path d="M6 12.5l4 4 8-9"/></svg></button></div>';
}
// Habits on Home: each habit is a real waffle. Its pockets are the last 4 weeks (a row per week, Monday to Sunday).
// Days you did it fill with honey. Tap any pocket to fill in a day you forgot; "Log today" does today.
const WAFW = 7, WAFR = 4, PK = 15, RG = 4, PAD = 6;
function waffleGrid(h, T, weeks = WAFR) {
  const s = hStats(h, T), start = addDays(weekStart(T), -7 * (weeks - 1)), gid = 'hw' + esc(h.id).replace(/[^a-z0-9]/gi, '');
  const W = PAD * 2 + WAFW * PK + (WAFW - 1) * RG, H = PAD * 2 + weeks * PK + (weeks - 1) * RG;
  let cells = '';
  for (let r = 0; r < weeks; r++) for (let c = 0; c < WAFW; c++) {
    const d = addDays(start, r * 7 + c), x = PAD + c * (PK + RG), y = PAD + r * (PK + RG), on = s.set.has(d), now = d === T, fut = d > T;
    const lbl = pd(d).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
    cells += '<g class="pk' + (on ? ' on' : '') + (now ? ' now' : '') + (fut ? ' fut' : '') + '"' + (fut ? '' : ' data-act="h-day" data-d="' + d + '" role="button" tabindex="0" aria-label="' + esc(lbl + (on ? ', done. Tap to clear' : ', tap to mark done')) + '"') + '><title>' + esc(lbl) + '</title>' +
      '<rect x="' + x + '" y="' + y + '" width="' + PK + '" height="' + PK + '" rx="3.2" class="pkb"' + (on ? ' style="fill:url(#' + gid + 'h)"' : '') + '/>' +
      (on ? '<ellipse cx="' + (x + 5) + '" cy="' + (y + 4.3) + '" rx="3" ry="1.6" class="gl"/>' : '<path d="M' + (x + 1.5) + ' ' + (y + PK - 1.2) + 'H' + (x + PK - 1.5) + '" class="lip"/>') + '</g>';
  }
  return '<svg class="wgrid" viewBox="0 0 ' + W + ' ' + H + '"><defs><linearGradient id="' + gid + 'd" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f6c46e"/><stop offset="1" stop-color="#df9a3e"/></linearGradient><linearGradient id="' + gid + 'h" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffd76a"/><stop offset="1" stop-color="#e4870d"/></linearGradient></defs>' +
    '<rect x="1" y="3" width="' + (W - 2) + '" height="' + (H - 2) + '" rx="11" class="wsh"/><rect x="0.5" y="0.5" width="' + (W - 1) + '" height="' + (H - 2) + '" rx="11" fill="url(#' + gid + 'd)" class="wbody"/>' + cells + '</svg>';
}
function habitWaffle(h, T) {
  const s = hStats(h, T), hot = s.streak >= 2, full = s.wk >= s.goal;
  const sub = hot ? s.streak + '-' + s.unit + ' streak' : full ? 'Goal hit this week' : s.wk + ' of ' + s.goal + ' this week';
  return '<div class="hwf2' + (s.doneToday ? ' today' : '') + (hot ? ' hot' : '') + '" data-hid="' + esc(h.id) + '">' +
    '<button class="hwfn2" data-act="h-open"><span>' + esc(h.title) + '</span><small>' + (hot ? '<i class="drip"></i>' : '') + esc(sub) + '</small></button>' +
    '<div class="wdays" aria-hidden="true">' + ['M', 'T', 'W', 'T', 'F', 'S', 'S'].map(x => '<span>' + x + '</span>').join('') + '</div>' + waffleGrid(h, T, 1) +
    '<div class="hacts"><button class="hlog' + (s.doneToday ? ' on' : '') + '" data-act="h-tick" aria-pressed="' + s.doneToday + '">' + (s.doneToday ? '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="M6 12.5l4 4 8-9" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>Done' : 'Log today') + '</button>' +
    '<button class="hcalb" data-act="h-open" aria-label="Month view for ' + esc(h.title) + '">' + CALI + '<span>Month</span></button></div></div>';
}
function renderHabits() {
  const T = today(), list = [...habits.values()].filter(h => !h.archived).sort((a, b) => a.created_at < b.created_at ? -1 : 1);
  return '<h3 class="sh rise" style="--i:4">Habits <span class="shs">this week · tap a day you missed</span><button class="hadd" data-act="h-new">＋ New</button></h3>' + (list.length ? '<div class="hwfs2 rise" style="--i:5">' + list.map(h => habitWaffle(h, T)).join('') + '</div>' : '<button class="hempty rise" style="--i:5" data-act="h-new">Add a habit you want to keep, like a walk or reading. Each day you do it fills a pocket of its waffle with honey.</button>');
}
async function saveHabit(h, isNew) {
  habits.set(h.id, h); render(); if (openId === '_h' + h.id) renderSheet();
  const { id, ...row } = h; delete row.created_at;
  const r = isNew ? await sb.from('habits').insert({ id, ...row, owner_id: me }) : await sb.from('habits').update(row).eq('id', id);
  if (r.error) showToast('Could not save habit: ' + r.error.message);
}
function toggleHabitDay(h, d, btn) {
  const on = h.days.includes(d); h.days = on ? h.days.filter(x => x !== d) : [...h.days, d].sort().slice(-400);
  if (!on) { if (btn) { const r = btn.getBoundingClientRect(); setTimeout(() => burst(r.left + r.width / 2, r.top + r.height / 2, 5), 30); } const bd = $('#buddy'); if (bd) { bd.classList.remove('cheer'); void bd.offsetWidth; bd.classList.add('cheer'); }
    const s = hStats(h, today()); if (d === today()) setTimeout(() => buddySay(([3, 7, 14, 21, 30, 50, 100].includes(s.streak) && s.unit === 'day' ? s.streak + '-day streak on ' + h.title.toLowerCase() + '. I’m putting it on the café wall.' : s.unit === 'week' && s.wk === s.goal && s.streak >= 2 ? s.streak + ' weeks in a row at your goal for ' + h.title.toLowerCase() + '. Mrs Hedgehog is impressed. Visibly.' : s.run >= 2 ? h.title + ' again. ' + s.run + ' days running.' : s.wk >= s.goal ? 'Weekly goal for ' + h.title.toLowerCase() + ': done. I’m framing this.' : h.title + ': ' + (s.wk === 1 ? 'first one this week. A start is a start.' : s.wk + ' times this week. Quietly impressive.'))), 200); }
  saveHabit(h);
}
async function loadHabits() { const { data, error } = await sb.from('habits').select('*'); if (!error && data) { habits = new Map(data.map(r => [r.id, { ...r, days: Array.isArray(r.days) ? r.days : [] }])); render(); } }
function renderHabitSheet() {
  const id = openId.slice(2), h = habits.get(id), isNew = !h, x = h || { title: '', emoji: EMOJI[0], per_week: 7, days: [] };
  let cal = '';
  if (h) {
    const T = today(), s = hStats(h, T), m0 = hMonth || T.slice(0, 7), first = m0 + '-01', start = weekStart(first), mName = pd(first).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
    const nextM = ds(new Date(pd(first).getFullYear(), pd(first).getMonth() + 1, 1)).slice(0, 7), prevM = ds(new Date(pd(first).getFullYear(), pd(first).getMonth() - 1, 1)).slice(0, 7);
    const cells = []; for (let i = 0; i < 42; i++) { const d = addDays(start, i); if (i >= 35 && d.slice(0, 7) !== m0) break; cells.push(d); }
    cal = '<div class="hstats" style="--h:' + hHue(h) + '"><div><b>' + s.wk + '</b><span>this week</span></div><div><b>' + s.month + '</b><span>this month</span></div><div><b>' + s.best + '</b><span>best run</span></div><div><b>' + s.total + '</b><span>all time</span></div></div>' +
      '<div class="hlogbig"><button class="hlog lg' + (s.doneToday ? ' on' : '') + '" data-act="h-tick">' + (s.doneToday ? '✓ Done today · tap to undo' : 'Log today') + '</button></div>' +
      '<h2 class="mhd"><button class="mnav" data-act="h-mon" data-m="' + prevM + '" aria-label="Previous month">‹</button><span>' + esc(mName) + '</span>' + (nextM <= T.slice(0, 7) ? '<button class="mnav" data-act="h-mon" data-m="' + nextM + '" aria-label="Next month">›</button>' : '<span class="mnav off"></span>') + '</h2><p class="meta mhelp">Tap any day to fill it in, or tap again to clear it.</p>' +
      '<div class="mwaf"><div class="mwd">' + ['M', 'T', 'W', 'T', 'F', 'S', 'S'].map(d => '<span>' + d + '</span>').join('') + '</div><div class="mgrid">' + cells.map(d => { const out = d.slice(0, 7) !== m0, fut = d > T, on = s.set.has(d); return '<button class="mp' + (on ? ' on' : '') + (d === T ? ' now' : '') + (out ? ' out' : '') + '"' + (fut ? ' disabled' : ' data-act="h-day" data-d="' + d + '"') + ' aria-pressed="' + on + '" aria-label="' + esc(pd(d).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })) + '">' + pd(d).getDate() + '</button>'; }).join('') + '</div></div>';
  }
  $('#sheet').innerHTML = '<div class="hd"><span class="meta">' + (isNew ? 'New habit' : 'Habit') + '</span><button class="btn sm ghost" data-act="close">Close</button></div>' + (h ? '<div class="hhead" style="--h:' + hHue(h) + '"><span class="hemo lg">' + esc(h.emoji) + '</span><div><div class="tt2">' + esc(h.title) + '</div><div class="meta">' + esc(hLine(h, hStats(h, today()))) + '</div></div></div>' : '') + cal +
    '<form data-form="habit" class="hform"><label class="fld"><span>What do you want to do?</span><input name="title" required maxlength="60" value="' + esc(x.title) + '" placeholder="e.g. Work out"></label><div class="fld"><span>Pick an icon</span><div class="emos">' + EMOJI.map(e => '<label><input type="radio" name="emoji" value="' + e + '"' + (e === x.emoji ? ' checked' : '') + '><span>' + e + '</span></label>').join('') + '</div></div><div class="fld"><span>How often? <small>a weekly goal, so a missed day never resets anything</small></span><div class="seg">' + [1, 2, 3, 4, 5, 6, 7].map(n => '<label><input type="radio" name="per" value="' + n + '"' + (n === x.per_week ? ' checked' : '') + '><span>' + (n === 7 ? 'Daily' : n + '×') + '</span></label>').join('') + '</div></div><div class="acts"><button class="btn go" type="submit">' + (isNew ? 'Add habit' : 'Save') + '</button>' + (h ? '<button class="btn ghost danger" type="button" data-act="h-del">' + (delArm ? 'Tap again to remove' : 'Remove habit') + '</button>' : '') + '</div></form>';
  if (isNew) setTimeout(() => $('#sheet [name=title]')?.focus(), 60);
}
function habitAct(a, b) {
  const hid = b.closest('[data-hid]')?.dataset.hid || (openId?.startsWith('_h') ? openId.slice(2) : null), h = hid && habits.get(hid);
  if (a === 'h-new') return openSheet('_hnew');
  if (a === 'h-open' && h) { hMonth = null; return openSheet('_h' + h.id); }
  if (a === 'h-mon') { hMonth = b.dataset.m; return renderSheet(); }
  if (a === 'h-tick' && h) { toggleHabitDay(h, today(), b); return; }
  if (a === 'h-day' && h) { toggleHabitDay(h, b.dataset.d, b); return; }
  if (a === 'h-yes' && h) { toggleHabitDay(h, today(), b); return; }
  if (a === 'h-del' && h) { if (!delArm) { delArm = true; return renderSheet(); } habits.delete(h.id); closeSheet(); sb.from('habits').delete().eq('id', h.id).then(r => r.error && showToast('Could not remove: ' + r.error.message)); showToast('Removed ' + h.title); }
}
function habitSubmit(f) {
  const id = openId.slice(2), h = habits.get(id), title = f.title.value.trim(); if (!title) return;
  const emoji = f.querySelector('[name=emoji]:checked')?.value || EMOJI[0], per = +(f.querySelector('[name=per]:checked')?.value || 7);
  if (h) { Object.assign(h, { title, emoji, per_week: per }); saveHabit(h); showToast('Saved'); }
  else { const n = { id: (crypto.randomUUID ? crypto.randomUUID() : uid()), title, emoji, per_week: per, days: [], archived: false, created_at: new Date().toISOString() }; saveHabit(n, true); closeSheet(); showToast(emoji + ' Added ' + title + '. Tick it on Home each time you do it.'); }
}

/* ---------- Linky: a small helper that asks the "done or next step?" questions ---------- */
// Biscuit: a small teddy bear. Voice: dry wit with a soft, sincere cheer underneath. Short lines, never nagging.
const PAL_NAME = 'Toffee';
const pickLine = a => a[Math.floor(Math.random() * a.length)];
const PAL = '<svg viewBox="0 0 80 80" aria-hidden="true"><defs><radialGradient id="fur" cx=".4" cy=".3" r=".8"><stop offset="0" stop-color="#dca66b"/><stop offset=".6" stop-color="#b5763a"/><stop offset="1" stop-color="#7c461b"/></radialGradient><radialGradient id="snout" cx=".5" cy=".3" r=".75"><stop offset="0" stop-color="#f6e3c6"/><stop offset="1" stop-color="#d8b085"/></radialGradient><radialGradient id="inear" cx=".5" cy=".55" r=".6"><stop offset="0" stop-color="#e7b38f"/><stop offset="1" stop-color="#9a5a2e"/></radialGradient><linearGradient id="wg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f3c172"/><stop offset="1" stop-color="#d48b33"/></linearGradient><filter id="fuzz" x="-10%" y="-10%" width="120%" height="120%"><feTurbulence type="fractalNoise" baseFrequency="1.3" numOctaves="2" seed="4"/><feDisplacementMap in="SourceGraphic" scale="1.8"/></filter><mask id="bite"><rect width="80" height="80" fill="#fff"/><circle cx="38.5" cy="42.2" r="4.4" fill="#000"/><circle cx="43.6" cy="41.4" r="3.6" fill="#000"/><circle cx="34.4" cy="42.8" r="2.4" fill="#000"/><circle class="bt bt1" cx="48.6" cy="41.6" r="3.6"/><circle class="bt bt2" cx="30" cy="43.2" r="3.4"/><circle class="bt bt3" cx="52.4" cy="46" r="3.4"/><circle class="bt bt4" cx="27.6" cy="47.6" r="3.2"/></mask></defs><ellipse cx="40" cy="77.2" rx="22" ry="2.6" fill="#000" opacity=".12"/><g filter="url(#fuzz)"><ellipse cx="40" cy="61" rx="21" ry="15.5" fill="url(#fur)"/><g class="ears"><circle cx="21" cy="14.5" r="8.4" fill="url(#fur)"/><circle cx="59" cy="14.5" r="8.4" fill="url(#fur)"/></g><ellipse cx="40" cy="30" rx="21.5" ry="18.5" fill="url(#fur)"/><ellipse cx="26.5" cy="73.5" rx="7.6" ry="4.6" fill="#a7652f"/><ellipse cx="53.5" cy="73.5" rx="7.6" ry="4.6" fill="#a7652f"/></g><circle cx="21.4" cy="15.2" r="4.6" fill="url(#inear)"/><circle cx="58.6" cy="15.2" r="4.6" fill="url(#inear)"/><ellipse cx="40" cy="64" rx="12" ry="9.5" fill="#e4bd8c" opacity=".55"/><g fill="#f2d3ad"><ellipse cx="26.5" cy="74.2" rx="3.4" ry="2.4"/><ellipse cx="53.5" cy="74.2" rx="3.4" ry="2.4"/><circle cx="22.4" cy="71.6" r="1.1"/><circle cx="25.4" cy="70.6" r="1.1"/><circle cx="28.6" cy="70.8" r="1.1"/><circle cx="51.4" cy="70.8" r="1.1"/><circle cx="54.6" cy="70.6" r="1.1"/><circle cx="57.6" cy="71.6" r="1.1"/></g><g fill="none" stroke="#7a4419" stroke-width=".7" stroke-linecap="round" opacity=".45"><path d="M33 13.5q1.4-1.6 2.6-.2M39 12.2q1.4-1.6 2.6-.2M45 13.4q1.4-1.6 2.6-.2M23.5 31q-1 1.5.2 2.8M56.5 31q1 1.5-.2 2.8M21 57q-1 1.8.4 3.2M59 57q1 1.8-.4 3.2"/></g><ellipse cx="28.6" cy="36.4" rx="3.4" ry="2" fill="#ec8f73" opacity=".3"/><ellipse cx="51.4" cy="36.4" rx="3.4" ry="2" fill="#ec8f73" opacity=".3"/><ellipse cx="40" cy="36.6" rx="9.6" ry="7.4" fill="url(#snout)"/><g class="eyes"><ellipse cx="31" cy="28" rx="2.7" ry="3.1" fill="#1c110a"/><ellipse cx="49" cy="28" rx="2.7" ry="3.1" fill="#1c110a"/><circle cx="32" cy="26.8" r="1.05" fill="#fff"/><circle cx="50" cy="26.8" r="1.05" fill="#fff"/><circle cx="30.3" cy="29.3" r=".5" fill="#fff" opacity=".55"/><circle cx="48.3" cy="29.3" r=".5" fill="#fff" opacity=".55"/></g><path d="M27.6 23.4q3-1.7 6-.3M46.4 23.1q3-1.4 6 .3" fill="none" stroke="#5e3213" stroke-width="1" stroke-linecap="round" opacity=".7"/><path d="M36.6 33q3.4-1.9 6.8 0q-.5 2.9-3.4 3.3q-2.9-.4-3.4-3.3z" fill="#2a1912"/><ellipse cx="38.7" cy="33.4" rx="1.3" ry=".55" fill="#fff" opacity=".4"/><path d="M40 36.3v2" stroke="#5a3520" stroke-width=".8" stroke-linecap="round"/><g class="jaw"><path d="M36.4 39.4q1.8 1.2 3.6-.2q1.8 1.4 3.6.2" fill="none" stroke="#5a3520" stroke-width=".85" stroke-linecap="round"/><ellipse cx="40" cy="41.1" rx="2.6" ry="1.6" fill="#5b2a1a"/><ellipse cx="40" cy="41.7" rx="1.4" ry=".7" fill="#d9776a"/></g><g class="hold"><g transform="rotate(-7 40 52)"><g mask="url(#bite)"><rect x="26.5" y="41" width="27" height="21" rx="4" fill="url(#wg)" stroke="#b96d22" stroke-width=".8"/><g fill="#c97a2a"><rect x="29.3" y="44" width="4.6" height="4.2" rx="1.1"/><rect x="35.3" y="44" width="4.6" height="4.2" rx="1.1"/><rect x="41.3" y="44" width="4.6" height="4.2" rx="1.1"/><rect x="47.3" y="44" width="3.6" height="4.2" rx="1.1"/><rect x="29.3" y="49.6" width="4.6" height="4.2" rx="1.1"/><rect x="35.3" y="49.6" width="4.6" height="4.2" rx="1.1"/><rect x="41.3" y="49.6" width="4.6" height="4.2" rx="1.1"/><rect x="47.3" y="49.6" width="3.6" height="4.2" rx="1.1"/><rect x="29.3" y="55.2" width="4.6" height="4.2" rx="1.1"/><rect x="35.3" y="55.2" width="4.6" height="4.2" rx="1.1"/><rect x="41.3" y="55.2" width="4.6" height="4.2" rx="1.1"/><rect x="47.3" y="55.2" width="3.6" height="4.2" rx="1.1"/></g><g fill="#ffe2a8" opacity=".55"><rect x="29.3" y="44" width="4.6" height="1" rx=".5"/><rect x="35.3" y="49.6" width="4.6" height="1" rx=".5"/><rect x="41.3" y="55.2" width="4.6" height="1" rx=".5"/></g><path d="M27.5 44.5q4 .8 7-.6q2 4.5.2 7.5q1.6-4-1.8-5q-1.5 5.5-1.8 1q-1.2-1.6-3.6-.8z" fill="#9b4a14" opacity=".85"/><rect x="46.4" y="42.6" width="6" height="4.6" rx="1.2" fill="#fff3b8" stroke="#e8cc6a" stroke-width=".5"/></g><path d="M34.6 42.2q1.6 1.6 3.4 1.7q2 .2 3.2-1.4q1.8 1.4 3.6.2" fill="none" stroke="#a8641f" stroke-width=".7" stroke-linecap="round" opacity=".8"/></g><g filter="url(#fuzz)"><ellipse cx="26.2" cy="53" rx="5.4" ry="4.8" fill="url(#fur)"/><ellipse cx="53.8" cy="51.5" rx="5.4" ry="4.8" fill="url(#fur)"/></g><path d="M28.6 50.6q1 1.6.4 3.6M51.4 49q-1 1.6-.4 3.6" fill="none" stroke="#7a4419" stroke-width=".7" stroke-linecap="round" opacity=".6"/></g><g class="crumbs" fill="#d9993f"><rect x="35" y="45" width="1.6" height="1.6" rx=".4"/><rect x="42.5" y="46" width="1.3" height="1.3" rx=".4"/><rect x="38.5" y="47" width="1.1" height="1.1" rx=".3"/><rect x="45" y="45.5" width="1" height="1" rx=".3"/></g><g class="zz"><path d="M28 28.4q3-2.6 6 0M46 28.4q3-2.6 6 0" fill="none" stroke="#1c110a" stroke-width="1.4" stroke-linecap="round"/></g><g class="pat"><ellipse cx="34" cy="60" rx="5" ry="4.2" fill="#b5763a"/><ellipse cx="46" cy="61" rx="5" ry="4.2" fill="#b5763a"/><path d="M32 58.6q1 1.4.4 3M48 59.6q-1 1.4-.4 3" fill="none" stroke="#7a4419" stroke-width=".7" opacity=".6"/></g></svg>';
let buddyMode = null, buddyIdx = 0, buddyMsg = null;
const bKey = id => 'chains.pal.' + today() + '.' + id;
const bSeen = id => { try { return !!localStorage.getItem(bKey(id)); } catch { return false; } };
const bMark = id => { try { localStorage.setItem(bKey(id), '1'); } catch {} };
function buddyPrompts() {
  const T = today(), out = [];
  for (const t of active()) {
    const c = cur(t);
    if (!c) out.push({ id: 'nx' + t.id, tid: t.id, text: '<b>' + esc(t.title) + '</b> has run out of steps. Finished, or is it just pretending?', btns: [['finish', '✓ It’s finished', 'ok'], ['nxopen', '＋ There’s more'], ['sz', 'Ask me tomorrow', '', '', 1]] });
    else if (waDue(t, T)) out.push({ id: 'rw' + t.id + T, tid: t.id, text: 'Time to remind ' + esc(t.remind.name || 'them') + ' about <b>' + esc(t.title) + '</b>. I’ve written the message; you just press send.', btns: [['rmdwa', 'Open WhatsApp', 'ok']] });
    else if (c.kind === 'wait' && (c.followUp || T) <= T && !snoozed(t, T)) out.push({ id: 'w' + t.id + c.followUp, tid: t.id, text: 'Has ' + esc(c.who ? whoLabel(c.who) : 'they') + ' done <b>' + esc(t.title) + '</b>? Today’s your check-in day.', btns: [['done', '✓ Done', 'ok'], ['nudge', 'Nudged them, check again in 3 days'], ['takeover', 'I’ll take it over']] });
    else if (t.deadline && diff(t.deadline, T) <= 1) out.push({ id: 'd' + t.id, tid: t.id, text: (diff(t.deadline, T) < 0 ? '<b>' + esc(t.title) + '</b> is overdue. I won’t tell anyone. Next bit: ' : '<b>' + esc(t.title) + '</b> is due ' + relDay(t.deadline, T) + '. Tiny next bit: ') + esc(c.text) + '.', btns: [['done', '✓ Done it', 'ok'], ['open', 'Show me']] });
    else if (daysSince(t.touched) >= 7 && !snoozed(t, T)) out.push({ id: 's' + t.id, tid: t.id, text: '<b>' + esc(t.title) + '</b> hasn’t moved in ' + daysSince(t.touched) + ' days. I think it’s napping. Wake it up?', btns: [['open', 'Wake it up', 'ok'], ['sz', 'Let it sleep a week', '', '', 7]] });
  }
  if (new Date().getHours() >= 17) for (const h of habits.values()) if (!h.archived && !h.days.includes(T)) out.push({ id: 'h' + h.id + T, hid: h.id, text: h.emoji + ' Quick one: did you <b>' + esc(h.title.charAt(0).toLowerCase() + h.title.slice(1)) + '</b> today? No judgement. Some judgement.', btns: [['h-yes', '✓ I did', 'ok'], ['b-close', 'Not today']] });
  return out.filter(p => !bSeen(p.id));
}
// Short reactions after you do something: a cheer with a raised eyebrow
let sayT;
function buddySay(text) {
  if (buddyMode || !$('#buddy')) return;
  const bub = $('#bub'); bub.innerHTML = '<p class="say">' + esc(text) + '</p>'; bub.hidden = false; bub.classList.add('quip'); $('#buddy').classList.add('talk');
  clearTimeout(sayT); sayT = setTimeout(() => { if (!buddyMode) { bub.hidden = true; bub.classList.remove('quip'); $('#buddy').classList.remove('talk'); } }, 3200);
}
const QUIPS = {
  step: ['Another square, syruped.', 'One down. Look at you, being a functioning adult.', 'Done. I’d clap but, paws.', 'Lovely. The list trembles.', 'That’s one fewer thing living in your head rent-free.', 'Tidy work 🤍'],
  goal: ['That’s your daily goal. Anything else is showing off. Encouraged, though.'],
  finish: ['Whole waffle, finished. I’m genuinely proud. Don’t tell anyone.', 'And that’s a wrap. Take a moment. A small one.'],
  wait: ['Noted. I’ll keep an eye on them. Both eyes, actually.'],
};
function renderBuddy() {
  let el = $('#buddy');
  if (!el) { el = document.createElement('div'); el.id = 'buddy'; el.innerHTML = '<div class="bub" id="bub" hidden></div><button class="pal" data-act="b-pal" aria-label="' + PAL_NAME + ', your helper">' + PAL + '<span class="dot" hidden></span></button>'; document.body.append(el); }
  el.hidden = !me || mode === 'loading';
  const ps = buddyPrompts(), bub = $('#bub'); el.querySelector('.dot').hidden = !ps.length || !!buddyMode;
  if (!buddyMode) { if (!bub.classList.contains('quip')) { bub.hidden = true; el.classList.remove('talk'); } return; }
  bub.classList.remove('quip');
  let body = '';
  if (buddyMode === 'ask') {
    if (!ps.length) { buddyMode = 'menu'; return renderBuddy(); }
    const p = ps[buddyIdx % ps.length];
    body = '<div ' + (p.hid ? 'data-hid="' + esc(p.hid) + '"' : 'data-id="' + esc(p.tid) + '"') + ' data-pid="' + esc(p.id) + '"><p>' + p.text + '</p><div class="bbtns">' + p.btns.map(([a, l, cls, f, d]) => '<button class="pill' + (cls ? ' ' + cls : '') + '" data-act="' + a + '"' + (f ? ' data-focus="' + f + '"' : '') + (d ? ' data-d="' + d + '"' : '') + '>' + l + '</button>').join('') + '</div>' + (ps.length > 1 ? '<div class="bfoot"><span>' + (buddyIdx % ps.length + 1) + ' of ' + ps.length + '</span><button class="lnk" data-act="b-skip">Next question ›</button></div>' : '') + '</div>';
  } else if (buddyMode === 'menu') {
    body = '<p><b>' + PAL_NAME + ' here.</b> ' + (buddyMsg ? esc(buddyMsg) : pickLine(['What are we tackling?', 'Reporting for duty. Small duty. I’m a small bear.', 'Need a hand? I have two. One’s holding a waffle, but still.'])) + '</p><div class="bmenu">' + (ps.length ? '<button data-act="b-ask">💬 ' + ps.length + ' thing' + (ps.length > 1 ? 's' : '') + ' I’ve been meaning to ask</button>' : '') + '<button data-act="b-what">👉 What should I do now?</button><button data-act="b-add">✏️ Add a task</button><button data-act="plan">✨ Plan my day <small>uses Claude</small></button><button data-act="b-how">❓ How does this work?</button></div>';
  } else if (buddyMode === 'how') {
    body = '<p><b>Every task is a waffle of small squares.</b> You only see the next one. Tick it and I’ll ask what comes next, so nothing quietly goes stale at the bottom of a list.</p><p>Finished squares fill with syrup. Finish the whole waffle and it gets a topping.</p><p>Waiting on someone? Mark the step “waiting” and I’ll remember to be annoying about it on the follow-up day. You’re welcome.</p><div class="bbtns"><button class="pill" data-act="b-pal">Back</button></div>';
  }
  bub.innerHTML = '<button class="bx" data-act="b-close" aria-label="Close">✕</button>' + body; bub.hidden = false; el.classList.add('talk');
}
function buddyAct(a, b) {
  if (a === 'b-pal') { buddyMsg = null; buddyMode = buddyMode && buddyMode !== 'how' ? null : 'menu'; }
  else if (a === 'b-close') { const pid = $('#bub [data-pid]')?.dataset.pid; if (pid) bMark(pid); buddyMode = null; }
  else if (a === 'b-skip') buddyIdx++;
  else if (a === 'b-ask') { buddyIdx = 0; buddyMode = 'ask'; }
  else if (a === 'b-how') buddyMode = 'how';
  else if (a === 'b-add') { buddyMode = null; toggleAdd(true); }
  else if (a === 'b-what') { const t = ranked(active().filter(inToday)).find(t => cur(t)); buddyMode = null; if (t) openSheet(t.id); else { buddyMode = 'menu'; buddyMsg = 'Nothing’s due today. Suspicious. Maybe pull something from Anytime?'; } }
  renderBuddy();
}
// after answering a question in the bubble, move on to the next one
function buddyAnswered(b) { const pid = b.closest('[data-pid]')?.dataset.pid; if (!pid) return; bMark(pid); setTimeout(() => { buddyMode = buddyPrompts().length ? 'ask' : null; renderBuddy(); }, 350); }
// Toffee waits to be tapped: a dot on him says he has questions, so the front page stays calm
function buddyWake() { renderBuddy(); }

// Adding a task or step: a little waffle iron opens and a fresh waffle hops out
function ironPop(head, sub) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  document.querySelector('.iron')?.remove();
  const el = document.createElement('div'); el.className = 'iron'; el.setAttribute('aria-hidden', 'true');
  let grid = ''; for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) grid += '<rect x="' + (25 + c * 9) + '" y="' + (8 + r * 7) + '" width="7" height="5" rx="1.3" fill="#c97d2c" opacity=".6"/>';
  el.innerHTML = '<svg viewBox="0 0 80 64"><g class="steam"><path d="M30 14c-3-4 3-6 0-10"/><path d="M40 12c-3-4 3-6 0-10"/><path d="M50 14c-3-4 3-6 0-10"/></g><g class="hop"><rect x="23" y="6" width="34" height="25" rx="5" fill="#e9b56c"/>' + grid + '</g><path d="M10 44h60a3 3 0 0 1 3 3v5a7 7 0 0 1-7 7H14a7 7 0 0 1-7-7v-5a3 3 0 0 1 3-3z" fill="#4a3a30"/><ellipse cx="40" cy="44" rx="27" ry="3.2" fill="#e9b56c" opacity=".9"/><rect x="73" y="47" width="6" height="4" rx="2" fill="#2f241d"/><circle cx="16" cy="51.5" r="1.8" fill="#f2a640"/><g class="lid"><path d="M11 43Q40 20 69 43z" fill="#5c4a3e"/><path d="M20 38Q40 26 60 38" fill="none" stroke="#7a6658" stroke-width="2" stroke-linecap="round"/><rect x="2" y="39" width="11" height="4" rx="2" fill="#2f241d"/></g></svg><b>' + esc(head) + '</b>' + (sub ? '<span>' + esc(sub) + '</span>' : '');
  document.body.append(el); setTimeout(() => el.remove(), 1900);
}
// Finishing a task: the waffle is served. Syrup pours over it and its flavour's topping drops on top.
// a small burst of colour when a step is done
// A small, quick spark of light and a floating "+XP" when something is done
function burst(x, y, xp, top) {
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (!reduce) { const cols = ['#e3a13a', '#c2502e', '#f6d58b', '#8a4f2a']; for (let i = 0; i < 10; i++) { const d = document.createElement('i'); d.className = 'conf'; const a = Math.PI * 2 * i / 10 + Math.random() * .3, r = 26 + Math.random() * 22; d.style.cssText = 'left:' + x + 'px;top:' + y + 'px;background:' + cols[i % cols.length] + ';--x:' + Math.cos(a) * r + 'px;--y:' + Math.sin(a) * r + 'px'; document.body.append(d); setTimeout(() => d.remove(), 700); } }
  if (top && !reduce) for (let i = 0; i < 3; i++) { const e = document.createElement('i'); e.className = 'tpop'; e.innerHTML = top; e.style.cssText = 'left:' + x + 'px;top:' + y + 'px;--x:' + ((i - 1) * 34 + Math.random() * 8) + 'px;--r:' + ((i - 1) * 30) + 'deg;animation-delay:' + i * 60 + 'ms'; document.body.append(e); setTimeout(() => e.remove(), 1200); }
  const f = document.createElement('span'); f.className = 'xpf'; f.textContent = '+1 square'; f.style.cssText = 'left:' + x + 'px;top:' + (y - 14) + 'px'; document.body.append(f); setTimeout(() => f.remove(), 1100);
  
}

// While typing, show what the quick-add understood (deadline, priority, steps)
// While typing, the add box guesses when the task belongs (Today, a date, Anytime) and shows it as chips you can change with one tap
let qWhen = null, qDate = null, qArea = null, qWho = null, qOther = null, qFu = null, addOpen = false;
function toggleAdd(on) { addOpen = on ?? !addOpen; render(); if (addOpen) $('#qin').focus(); }
// "@Shreyas send the quote" or "waiting on Shreyas for the quote" → Waiting, with Shreyas as the person
function waitWho(v) {
  const m = v.match(/(?:^|\s)@([\p{L}][\p{L}\p{N}._-]{0,30})/u) || v.match(/^\s*wait(?:ing)?\s+(?:on|for)\s+([\p{L}][\p{L}\p{N}._-]{0,30})\b/iu);
  if (!m) return null;
  return { name: m[1].charAt(0).toUpperCase() + m[1].slice(1), rest: v.replace(m[0], ' ').replace(/^\s*(?:to|for)\s+/i, '').replace(/\s+/g, ' ').trim() };
}
function quickWhen(p, v) {
  const ww = v != null && waitWho(v), other = qOther != null ? qOther : !!ww;
  return { w: qWhen || (p.priority === 2 ? 'today' : p.deadline ? 'date' : 'anytime'), date: qDate || p.deadline, other, who: qWho != null ? qWho : ww ? ww.name : '', fu: qFu || addDays(today(), 3) };
}
function renderParse() {
  const v = $('#qin').value.trim(), el = $('#parse');
  if (!v) { qWhen = qDate = qArea = qWho = qOther = qFu = null; if (newAreaAt === 'q') newAreaAt = null; const f = document.activeElement === $('#qin'); el.hidden = !f; el.innerHTML = '<span class="help">Type the task. Then pick <b class="kw">When</b>, <b class="kp">Who</b> and, if you like, a <b class="kc">Category</b>.</span>'; return; }
  const p = parseQuick(v, today()), q = quickWhen(p, v);
  el.hidden = false;
  const CLK = '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><circle cx="8" cy="8" r="6"/><path d="M8 4.8V8l2.2 1.4"/></svg>';
  const PPL = '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><circle cx="8" cy="5.5" r="2.5"/><path d="M3 13.5c.6-2.7 2.6-4 5-4s4.4 1.3 5 4"/></svg>';
  const TAG = '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M2.5 8.6V3.2c0-.4.3-.7.7-.7h5.4l5 5-6.1 6.1z"/><circle cx="5.6" cy="5.6" r="1"/></svg>';
  const row = (k, ico, label, body) => '<div class="prow pr-' + k + '"><span class="plab">' + ico + label + '</span><div class="pch">' + body + '</div></div>';
  const known = [...new Set([...others().map(nameOf), ...contacts.map(c => c.name), ...[...tasks.values()].flatMap(t => t.steps.map(s => s.who)).filter(w => w && !people.has(w))])];
  const fuPreset = [1, 3, 7].some(n => q.fu === addDays(today(), n));
  el.innerHTML =
    row('when', CLK, 'When', WHEN.map(([k, e, l]) => '<button type="button" class="wchip' + (q.w === k ? ' on' : '') + '" data-act="qw" data-w="' + k + '">' + (k === 'date' && q.date ? esc(fmt(q.date).replace(/^./, c => c.toUpperCase())) : l) + '</button>').join('') +
      (q.w === 'date' && !q.date ? '<input type="date" id="qdate" min="' + today() + '" aria-label="Pick a date">' : '') + (p.steps.length > 1 ? '<span class="tag">' + p.steps.length + ' steps</span>' : '')) +
    row('who', PPL, 'Who', '<button type="button" class="wchip' + (!q.other ? ' on' : '') + '" data-act="qwhom" data-o="0">Me</button><button type="button" class="wchip' + (q.other ? ' on' : '') + '" data-act="qwhom" data-o="1">Someone else</button>' +
      (q.other ? '<div class="qwho"><label><span>Who is doing it?</span><input id="qwho" list="qwhoList" placeholder="e.g. Shreyas" value="' + esc(q.who) + '" maxlength="40" autocomplete="off"></label><datalist id="qwhoList">' + known.map(n => '<option value="' + esc(n) + '">').join('') + '</datalist><div class="qfu"><span>Check in</span>' + [[1, 'Tomorrow'], [3, 'In 3 days'], [7, 'Next week']].map(([n, l]) => '<button type="button" class="wchip' + (q.fu === addDays(today(), n) ? ' on' : '') + '" data-act="qfu" data-n="' + n + '">' + l + '</button>').join('') + '<label class="wchip' + (fuPreset ? '' : ' on') + ' qfud">' + (fuPreset ? 'Pick a date' : esc(fmt(q.fu))) + '<input type="date" id="qfu" value="' + q.fu + '" min="' + today() + '" aria-label="Check-in date"></label></div><small>It goes in Waiting. On that day it shows in Today and Toffee asks if it’s done.</small></div>' : '')) +
    row('cat', TAG, 'Category', areasT().map(a => '<button type="button" class="wchip ac' + (qArea === a[0] ? ' on' : '') + '" style="--h:' + a[1] + '" data-act="qarea" data-a="' + esc(a[0]) + '">' + areaIcon(a) + esc(a[0]) + '</button>').join('') + (newAreaAt === 'q' ? '<input class="newarea" id="qnewarea" placeholder="Name, then Enter" maxlength="24" aria-label="New category name">' : '<button type="button" class="wchip anew" data-act="newarea" data-at="q">＋ New</button>') + '<span class="popt">optional</span>');
}

/* ---------- Toffee's Waffle Café: every finished task is a waffle served ---------- */
// [key, name, unlocks at (waffles served), how it lands]
const TOPS = [
  ['butter', 'Butter', 0, 'A pat lands and melts down the squares'],
  ['honey', 'Honey', 5, 'A honey ribbon drizzles in a slow zigzag'],
  ['blue', 'Blueberries', 10, 'Berries drop, bounce and roll into the pockets'],
  ['straw', 'Strawberries', 20, 'Slices fan out across the top'],
  ['banana', 'Banana', 30, 'Banana coins hop on one by one'],
  ['choc', 'Chocolate', 45, 'Chips rain down and soften'],
  ['cream', 'Whipped cream', 60, 'A swirl is piped on, then a berry'],
  ['sprink', 'Sprinkles', 80, 'A short sprinkle shower'],
  ['maple', 'Maple syrup', 100, 'Syrup pours and fills every square'],
  ['ice', 'Ice cream', 150, 'A scoop plops on. Toffee leans in for a lick'],
  ['sugar', 'Powdered sugar', 200, 'A soft dusting falls like snow'],
  ['gold', 'Golden waffle', 300, 'The waffle turns gold and shines'],
];
// small drawn toppings, so the shelf and waffles share one look
const TOPSVG = {
  butter: '<rect x="5" y="7" width="14" height="10" rx="2.5" fill="#fff1a8" stroke="#e5c85a"/><rect x="7" y="8.5" width="6" height="2" rx="1" fill="#fff" opacity=".7"/>',
  honey: '<path d="M7 6h10v3c3 1 3 9-5 10c-8-1-8-9-5-10z" fill="#f2b33d" stroke="#c98417"/><rect x="6.5" y="4" width="11" height="3" rx="1.5" fill="#c98417"/>',
  blue: '<circle cx="9" cy="13" r="4.2" fill="#4a5fc1"/><circle cx="15.5" cy="11" r="4.2" fill="#5b6fd6"/><circle cx="13" cy="16.5" r="3.6" fill="#3d4fa8"/><path d="M14.5 9.5l1 .8 1-.8" stroke="#2a3680" fill="none"/>',
  straw: '<path d="M12 20c-5-2-7-7-6-10c1-3 4-3 6-2c2-1 5-1 6 2c1 3-1 8-6 10z" fill="#e84a5f"/><path d="M9 7.5l3 1.5 3-1.5-1 -2.5-2 1-2-1z" fill="#4caf50"/><g fill="#ffd6a0"><circle cx="10" cy="12" r=".7"/><circle cx="14" cy="12" r=".7"/><circle cx="12" cy="15" r=".7"/></g>',
  banana: '<circle cx="9" cy="12" r="4.5" fill="#fbe7a1" stroke="#e8c45a"/><circle cx="15.5" cy="13" r="4.5" fill="#fbe7a1" stroke="#e8c45a"/><circle cx="9" cy="12" r="1" fill="#c9a24a"/><circle cx="15.5" cy="13" r="1" fill="#c9a24a"/>',
  choc: '<path d="M6 17l3-7 3 7z" fill="#5a3320"/><path d="M12 15l3-7 3 7z" fill="#6e4028"/><path d="M9 20l2.5-5.5 2.5 5.5z" fill="#4a2a1a"/>',
  cream: '<path d="M5 18c0-3 3-4 7-4s7 1 7 4z" fill="#fffaf2" stroke="#e8dccb"/><path d="M7 14c0-3 3-4 5-4s5 1 5 4z" fill="#fffdf8" stroke="#e8dccb"/><path d="M10 10c0-3 4-4 4-6c1 2 0 4-4 6z" fill="#fffdf8" stroke="#e8dccb"/><circle cx="14.5" cy="7" r="2" fill="#e84a5f"/>',
  sprink: '<g stroke-width="2.2" stroke-linecap="round"><path d="M6 8l2 1.5" stroke="#ff6b9a"/><path d="M14 6l2.5-.5" stroke="#5bc0eb"/><path d="M10 13l-1 2" stroke="#ffd23f"/><path d="M16 12l2 1" stroke="#7bd389"/><path d="M7 17l2.2-.6" stroke="#9b5de5"/><path d="M13 18l1.6 1.4" stroke="#ff8c42"/></g>',
  maple: '<path d="M12 3l1.6 3.4 3-1-1 3.4 3.4.6-2.6 2.4 1.6 2.2-3.4-.4L14 17h-1.2v3h-1.6v-3H10l-.6-3.4-3.4.4 1.6-2.2L5 9.4l3.4-.6-1-3.4 3 1z" fill="#c8692a"/>',
  ice: '<path d="M7 13a5 5 0 0 1 10 0z" fill="#fbe3ec"/><circle cx="12" cy="10.5" r="5" fill="#fff1f5" stroke="#efc5d4"/><path d="M7.5 13c1 2 2 0 3 1.6s2-.6 3 .4 2-1 3-.2" fill="none" stroke="#efc5d4"/><path d="M9 15l3 6 3-6z" fill="#e0a85e"/>',
  sugar: '<g fill="#fff" stroke="#e5dccc" stroke-width=".6"><circle cx="7" cy="8" r="1.4"/><circle cx="13" cy="6" r="1.1"/><circle cx="17" cy="10" r="1.4"/><circle cx="10" cy="12" r="1.2"/><circle cx="15" cy="15" r="1.4"/><circle cx="8" cy="17" r="1.1"/><circle cx="12" cy="18.5" r="1.3"/></g>',
  gold: '<rect x="5" y="5" width="14" height="14" rx="3" fill="#f4c542" stroke="#c9961a"/><g fill="#d9a520"><rect x="7.5" y="7.5" width="3.5" height="3.5" rx=".8"/><rect x="13" y="7.5" width="3.5" height="3.5" rx=".8"/><rect x="7.5" y="13" width="3.5" height="3.5" rx=".8"/><rect x="13" y="13" width="3.5" height="3.5" rx=".8"/></g><path d="M17 4l.8 1.6 1.6.8-1.6.8L17 9l-.8-1.8L14.6 6.4l1.6-.8z" fill="#fff"/>',
};
const topIcon = (k, cls) => '<svg class="tico' + (cls || '') + '" viewBox="0 0 24 24" aria-hidden="true">' + (TOPSVG[k] || TOPSVG.butter) + '</svg>';
// The café story: chapters unlock as waffles are served. Upgrades, fix-ups, more seats and new customers, in turn.
// kind: open | fix | kit (appliance) | seat | guest. adds = what the chapter brings into the café.
// A beat: who speaks, the line, and cues: "go-x" puts a class on the stage, "in-x" brings in thing x.
const CH = [
  { at: 0, kind: 'open', title: 'Opening day', sum: 'An empty café, one waffle iron, and a bear with ambitions.', adds: [], pre: 'pre-open', beats: [
    ['', 'A quiet street. A little shop with the shutters down.', 'go-open'], ['Toffee', 'Right. A café. How hard can it be.', 'go-shutter'],
    ['', 'The waffle iron coughs, splutters, and puffs out one hopeful cloud of steam.', 'go-iron1'], ['Toffee', 'That’s the spirit.', 'go-nod'],
    ['Toffee', 'First waffle goes to whoever finishes the first thing on their list. That’s you, by the way.', 'go-wave']] },
  { at: 3, kind: 'fix', title: 'A fresh coat of paint', sum: 'The walls were grey and cracked. Not any more.', teaser: 'Those walls have seen better days.', adds: ['paint'], beats: [
    ['', 'Three waffles in. Toffee stares at the walls. The walls stare back, grey and cracked.', 'go-squint'], ['Toffee', 'We can do better than this.', 'go-nod'],
    ['', 'A roller, a tin of buttercream yellow, and a very long afternoon.', 'in-paint'], ['Toffee', 'There. Now it smells like paint and waffles. Mostly waffles.', 'go-wave']] },
  { at: 6, kind: 'fix', title: 'The sign goes up', sum: 'Toffee hangs the sign. It’s slightly crooked. He’s decided that’s charming.', teaser: 'Every café needs a name above the door.', adds: ['sign'], beats: [
    ['', 'Toffee drags a stool to the front of the shop.', 'go-stool'], ['Toffee', 'Up you go.', 'in-sign'], ['', 'The sign settles. Slightly to the left.', 'go-tilt'],
    ['Toffee', 'It’s crooked.', 'go-squint'], ['Toffee', 'No. It’s charming. We’re keeping it.', 'go-nod']] },
  { at: 10, kind: 'guest', title: 'The first regular', sum: 'Mrs Hedgehog arrives. She only wants berries, and she has opinions.', teaser: 'Someone small and prickly is reading the menu outside.', adds: ['hedge'], beats: [
    ['', 'Ding. The door opens for the very first time.', 'go-bell go-door'], ['', 'In walks a hedgehog with a very sensible handbag.', 'go-hedge'],
    ['Mrs Hedgehog', 'Blueberries. No syrup. No conversation.', 'go-hedgetalk'], ['Toffee', 'Coming right up.', 'go-cook'],
    ['', 'She counts the blueberries. All twelve. She takes one bite.', 'go-serve'], ['Mrs Hedgehog', '…Acceptable.', 'go-hedgenod'],
    ['Toffee', 'She’ll be back. They always come back for the blueberries.', 'go-wink']] },
  { at: 15, kind: 'kit', title: 'A proper coffee machine', sum: 'Waffles need coffee. Toffee finally gets a real machine.', teaser: 'Mrs Hedgehog has been asking about coffee. Pointedly.', adds: ['coffee'], beats: [
    ['Mrs Hedgehog', 'A café. With no coffee.', 'go-hedgetalk'], ['Toffee', 'It’s on its way. Probably.', 'go-squint'],
    ['', 'A gleaming espresso machine, all chrome and opinions.', 'in-coffee'], ['', 'It hisses. It gurgles. It produces one perfect cup.', 'go-brew'],
    ['Mrs Hedgehog', 'Finally.', 'go-hedgenod']] },
  { at: 20, kind: 'fix', title: 'Plants in the window', sum: 'A little green makes everything better.', teaser: 'The windowsill looks lonely.', adds: ['plants'], beats: [
    ['', 'Twenty waffles. Toffee comes back from the market with his arms full of leaves.', 'go-wave'], ['', 'A fern for the sill. A fat little succulent. Something with flowers.', 'in-plants'],
    ['Toffee', 'I’ve named them all. I won’t be telling you the names.', 'go-nod']] },
  { at: 25, kind: 'kit', title: 'A second iron', sum: 'Business is good enough for a second waffle iron. Toffee has named it Gerald.', teaser: 'There’s a delivery with far too much tape on it.', adds: ['gerald'], beats: [
    ['', 'A box arrives, with far too much tape.', 'in-box'], ['Toffee', 'Ah. Reinforcements.', 'go-unbox'],
    ['', 'A second waffle iron. It looks at Toffee. Toffee looks at it.', 'in-gerald'], ['Toffee', 'I’ll call you Gerald.', 'go-nod'],
    ['Gerald', '(steams, once, meaningfully)', 'go-geraldsteam'], ['Mrs Hedgehog', 'He seems reliable.', 'go-hedgenod']] },
  { at: 30, kind: 'seat', title: 'Two more tables', sum: 'Two little tables and four chairs. Room for company.', teaser: 'Mrs Hedgehog keeps eating standing up.', adds: ['tables'], beats: [
    ['Mrs Hedgehog', 'I have been standing for twenty waffles.', 'go-hedgetalk'], ['Toffee', 'Say no more.', 'go-cook'],
    ['', 'Two round tables, four wobbly chairs, and a folded napkin under one leg.', 'in-tables'], ['Mrs Hedgehog', 'The left one wobbles.', 'go-hedgenod'],
    ['Toffee', 'That’s its personality.', 'go-wink']] },
  { at: 40, kind: 'guest', title: 'Fairy lights and Pip', sum: 'Fairy lights and a window seat. Pip the rabbit claimed it immediately.', teaser: 'Someone keeps pressing their nose against the window.', adds: ['lights', 'seat', 'pip'], beats: [
    ['', 'Forty waffles. The evenings are drawing in.', 'go-dusk'], ['Toffee', 'A little atmosphere never hurt anyone.', 'in-lights'],
    ['', 'A window seat, with a cushion that is far too comfortable.', 'in-seat'], ['', 'Ding. Something fast and fluffy bounces straight past the counter.', 'go-bell go-door go-pip'],
    ['Pip', 'Is this seat taken? It is now. Strawberries please. And banana. And chocolate. And—', 'go-piptalk'], ['Toffee', 'One topping at a time, Pip.', 'go-squint'],
    ['Mrs Hedgehog', 'Youth.', 'go-hedgenod']] },
  { at: 50, kind: 'kit', title: 'The cake stand', sum: 'A glass dome on the counter, with something sweet under it.', teaser: 'Pip keeps asking what else is on the menu.', adds: ['cake'], beats: [
    ['Pip', 'Do you have anything that isn’t a waffle?', 'go-piptalk'], ['Toffee', 'Do I have anything that isn’t a waffle.', 'go-squint'],
    ['', 'A glass cake stand, with a single honey cake under the dome.', 'in-cake'], ['Toffee', 'It’s for looking at. Mostly.', 'go-nod'],
    ['Pip', '(looks at it very, very hard)', 'go-piptalk']] },
  { at: 60, kind: 'guest', title: 'The late shift', sum: 'Mr Owl starts coming in after dark. Honey, no conversation.', teaser: 'The café stays open a little later. Someone wise is watching.', adds: ['owl'], night: 1, beats: [
    ['', 'Sixty waffles. The café stays open after dark now.', 'go-night'], ['', 'Pip is asleep in the window seat. Mrs Hedgehog has gone home.', 'go-sleepers'],
    ['', 'A soft flutter. Someone lands on the windowsill without a sound.', 'go-owl'], ['Mr Owl', 'Honey.', 'go-owltalk'], ['Toffee', 'Anything else?', 'go-cook'],
    ['Mr Owl', '…Hoo.', 'go-owlblink'], ['', 'He leaves a coin, and one approving blink. Then he’s gone.', 'go-coin']] },
  { at: 70, kind: 'fix', title: 'New floor tiles', sum: 'Black and cream tiles, laid one square at a time. Like everything else.', teaser: 'The floorboards have started squeaking in a minor key.', adds: ['tiles'], beats: [
    ['', 'Seventy waffles. The floorboards squeak. Gerald steams disapprovingly.', 'go-geraldsteam'], ['Toffee', 'One square at a time. That’s how we do things here.', 'go-nod'],
    ['', 'Black. Cream. Black. Cream. All the way to the door.', 'in-tiles'], ['Pip', 'It looks like a giant waffle!', 'go-piptalk'], ['Toffee', 'That was entirely on purpose.', 'go-wink']] },
  { at: 80, kind: 'guest', title: 'Mabel brings flowers', sum: 'Mabel the goat runs the flower stall next door. She pays in daisies.', teaser: 'There’s a smell of fresh flowers coming from next door.', adds: ['mabel', 'flowers'], beats: [
    ['', 'Ding. A goat in gardening gloves, carrying an armful of daisies.', 'go-bell go-door in-mabel'], ['Mabel', 'I run the flower stall. I couldn’t help noticing you have no flowers.', 'go-mabeltalk'],
    ['', 'A little vase on every table.', 'in-flowers'], ['Mabel', 'One waffle, any topping. I’ll eat the napkin too, if that’s all right.', 'go-mabeltalk'],
    ['Toffee', 'It is not all right, Mabel.', 'go-squint']] },
  { at: 90, kind: 'fix', title: 'The bookshelf', sum: 'Mrs Hedgehog donates her favourite books. They are alphabetised.', teaser: 'Mrs Hedgehog has been carrying a very heavy bag.', adds: ['books'], beats: [
    ['Mrs Hedgehog', 'A café should have books. I have brought some books.', 'go-hedgetalk'], ['', 'A small shelf on the wall, and twelve books in perfect order.', 'in-books'],
    ['Toffee', 'Thank you. That’s very—', 'go-nod'], ['Mrs Hedgehog', 'They are for reading, not for crumbs.', 'go-hedgenod']] },
  { at: 100, kind: 'guest', title: 'A queue out the door', sum: 'There’s a queue. Toffee is pretending to be calm about it.', teaser: 'Word is getting out.', adds: ['queue'], beats: [
    ['', 'One hundred waffles. The bell will not stop ringing.', 'go-bell go-door'], ['', 'A cat in a hurry. A duck in a scarf. Someone behind them, and someone behind them.', 'in-queue'],
    ['Toffee', 'I am perfectly calm. Gerald, are you calm?', 'go-juggle'], ['Gerald', '(steams frantically)', 'go-geraldsteam'],
    ['Mrs Hedgehog', 'I was here first. Spiritually.', 'go-hedgetalk'], ['Toffee', 'A queue. For waffles. For things you got done.', 'go-nod']] },
  { at: 120, kind: 'kit', title: 'The copper press', sum: 'The old iron retires to a shelf. A shining copper press takes its place.', teaser: 'The first waffle iron has been coughing again.', adds: ['copper'], beats: [
    ['', 'The first waffle iron gives one last cough, and a very small puff.', 'go-iron1'], ['Toffee', 'You’ve earned a rest, old friend.', 'go-nod'],
    ['', 'In its place: a copper waffle press, polished until it glows.', 'in-copper'], ['Gerald', '(steams, slightly jealous)', 'go-geraldsteam'], ['Toffee', 'Don’t be like that, Gerald.', 'go-squint']] },
  { at: 140, kind: 'fix', title: 'Music', sum: 'A record player in the window. Slow songs, mostly about breakfast.', teaser: 'It’s a bit too quiet in here.', adds: ['music'], beats: [
    ['Pip', 'It’s too quiet. I can hear Gerald thinking.', 'go-piptalk'], ['', 'A little record player on the windowsill. Toffee lowers the needle.', 'in-music'],
    ['', 'Something slow and warm, with a trumpet.', 'go-music'], ['Mr Owl', '(hums, very quietly, from somewhere)', '']] },
  { at: 160, kind: 'guest', title: 'Professor Tortoise', sum: 'A very old tortoise arrives. It takes him the whole chapter to reach a table.', teaser: 'Someone set off for the café a long time ago. He’s nearly here.', adds: ['tortoise'], beats: [
    ['', 'Ding. The door opens. Nothing happens for a while.', 'go-bell go-door'], ['', 'Then, very slowly, a tortoise in a tweed hat.', 'go-tort'],
    ['Professor Tortoise', 'Good… morning.', 'go-torttalk'], ['Toffee', 'It’s the afternoon, Professor.', 'go-squint'], ['Professor Tortoise', 'It was morning… when I set off.', 'go-torttalk'],
    ['', 'He orders one waffle, and finishes it eventually. Slow and steady. He would know.', 'go-nod']] },
  { at: 180, kind: 'seat', title: 'The terrace', sum: 'Tables outside, under a striped awning. Summer has arrived.', teaser: 'It’s getting crowded. There’s space outside, though.', adds: ['terrace'], beats: [
    ['', 'One hundred and eighty waffles. There isn’t a free chair in the place.', 'go-juggle'], ['Toffee', 'Right. Outside it is.', 'go-nod'],
    ['', 'A striped awning, and a little table on the pavement.', 'in-terrace'], ['Mabel', 'I could put geraniums out there. Lots of geraniums.', 'go-mabeltalk'], ['Toffee', 'Some geraniums, Mabel.', 'go-wink']] },
  { at: 200, kind: 'fix', title: 'A chandelier', sum: 'A little brass chandelier, because why not.', teaser: 'Toffee has been looking at the ceiling a lot.', adds: ['chand'], beats: [
    ['', 'Two hundred waffles. Toffee looks up at the bare ceiling.', 'go-squint'], ['Toffee', 'It needs something.', 'go-nod'],
    ['', 'A small brass chandelier, with five warm bulbs.', 'in-chand'], ['Pip', 'Fancy!', 'go-piptalk'], ['Mrs Hedgehog', 'Ostentatious. I approve.', 'go-hedgenod']] },
  { at: 225, kind: 'guest', title: 'The squirrel twins', sum: 'Hazel and Nut, who share everything except their waffles.', teaser: 'Two small someones are arguing outside.', adds: ['squir'], beats: [
    ['', 'Ding. Two squirrels, mid-argument.', 'go-bell go-door in-squir'], ['Hazel', 'I want chocolate.', 'go-squirtalk'], ['Nut', 'We always get what you want.', 'go-squirtalk'],
    ['Toffee', 'Two waffles. Two toppings. Nobody has to share.', 'go-cook'], ['', 'Silence. Then, at exactly the same moment:', 'go-squirtalk'], ['Hazel', 'Can I try yours?', 'go-squirtalk']] },
  { at: 250, kind: 'kit', title: 'An apprentice', sum: 'Pip starts helping behind the counter. Mostly helping themselves.', teaser: 'Pip has been watching Toffee cook very closely.', adds: ['appr'], beats: [
    ['Pip', 'Can I help? I’ve been watching. I know everything.', 'go-piptalk'], ['Toffee', 'Everything.', 'go-squint'],
    ['', 'A tiny chef’s hat, and a step stool behind the counter.', 'in-appr'], ['Pip', 'Order up! Strawberry, banana, chocolate and—', ''], ['Toffee', 'One topping at a time, Pip.', 'go-nod']] },
  { at: 275, kind: 'fix', title: 'Winter in the café', sum: 'Snow outside, a garland inside, and a wreath on the door.', teaser: 'It’s getting colder outside.', adds: ['winter'], beats: [
    ['', 'Two hundred and seventy-five waffles. The first snow.', 'in-winter'], ['Toffee', 'Hot chocolate on the house. Don’t tell anyone.', 'go-cook'],
    ['Mr Owl', '(accepts a hot chocolate, blinks twice, which means a lot)', 'go-owlblink']] },
  { at: 300, kind: 'open', title: 'The golden anniversary', sum: 'Everyone comes back for the three-hundredth waffle.', teaser: 'Something golden is coming.', adds: ['tower'], beats: [
    ['', 'Three hundred waffles. Everyone is here. The lights go down.', 'go-dim'], ['', 'Toffee carries out a tower of waffles, with a golden one on top.', 'in-tower'],
    ['Toffee', 'Three hundred. Every single one was something you got done.', 'go-speech'], ['Mrs Hedgehog', 'I suppose that deserves a smile.', 'go-hedgenod'],
    ['', 'And for the first time in public, she smiles.', 'go-smile go-confetti'], ['Toffee', 'Right. Back to it. Those waffles won’t serve themselves.', 'go-wave']] },
  { at: 350, kind: 'kit', title: 'The waffle tower', sum: 'Three irons now, stacked like a tower. Gerald is the boss.', teaser: 'Gerald seems to be expecting someone.', adds: ['iron3'], beats: [
    ['', 'Another box, with even more tape.', 'go-unbox'], ['', 'A third iron, and a little shelf so they stack.', 'in-iron3'], ['Toffee', 'Gerald, meet Geraldine.', 'go-nod'], ['Gerald', '(steams, shyly)', 'go-geraldsteam']] },
  { at: 400, kind: 'open', title: 'The waffle festival', sum: 'Bunting from the café to the end of the street. Everyone you’ve met, and more.', teaser: 'Mabel is planning something big.', adds: ['fest'], beats: [
    ['Mabel', 'Four hundred waffles! We should have a festival.', 'go-mabeltalk'], ['', 'Bunting goes up from the sign to the door.', 'in-fest'],
    ['Pip', 'Can there be a waffle-eating contest?', 'go-piptalk'], ['Professor Tortoise', 'I’ll… enter.', 'go-torttalk'],
    ['Toffee', 'Thank you for every one of them. Now, who’s hungry?', 'go-speech go-confetti']] },
];
const CHAPTERS = CH.map(c => [c.at, c.title, c.sum]);
// what the café holds once chapter i has happened
const flagsAt = i => { const f = {}; for (let j = 0; j <= i && j < CH.length; j++) CH[j].adds.forEach(k => f[k] = 1); return f; };
const REGULARS = [
  [10, 'Mrs Hedgehog', 'blue', ['Mrs Hedgehog says the berries were acceptable. High praise.', 'Mrs Hedgehog counted her blueberries. All present.', 'Mrs Hedgehog nodded at your progress. Once. Briefly.']],
  [40, 'Pip', 'straw', ['Pip has reserved the window seat. Again.', 'Pip wants to know if strawberries count as a vegetable. They don’t.', 'Pip says you’re on a roll. Pip says that about everyone.']],
  [60, 'Mr Owl', 'honey', ['Mr Owl took his honey waffle and left without a word. A rave review, for him.', 'Mr Owl blinked approvingly at your list.']],
  [80, 'Mabel', 'straw', ['Mabel left daisies on every table. And ate one.', 'Mabel says your list looks like a well-kept garden.']],
  [160, 'Professor Tortoise', 'maple', ['Professor Tortoise has nearly finished yesterday’s waffle.', 'The Professor says slow and steady. He would know.']],
  [225, 'The squirrel twins', 'choc', ['Hazel and Nut are arguing about toppings again.', 'The twins agreed on something. Toffee is writing down the date.']],
];
// served = tasks you finished, oldest first
function served() { return [...tasks.values()].filter(t => mine(t) && t.done).sort((a, b) => (a.doneAt || 0) - (b.doneAt || 0)); }
const unlockedAt = n => TOPS.filter(x => x[2] <= n);
const chapterAt = n => { let c = 0; CHAPTERS.forEach((x, i) => { if (n >= x[0]) c = i; }); return c; };
const hashN = s => [...String(s)].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
// which topping a served waffle got: the newest topping for the 3 waffles after it unlocks, then a mix of what you have
function toppingFor(t) {
  const L = served(), i = L.indexOf(t), n = i < 0 ? L.length : i, have = unlockedAt(n), last = have[have.length - 1];
  if (n - last[2] < 3) return last[0];
  return have[hashN(t.id) % have.length][0];
}
function weekKey(d) { return weekStart(d); }
function cafeStats() {
  const L = served(), T = today(), ws = weekStart(T), lws = addDays(ws, -7), by = new Map(), weeks = new Map();
  let thisW = 0, lastW = 0;
  for (const t of L) {
    const d = ds(new Date(t.doneAt || t.touched || now())), w = weekStart(d);
    if (w === ws) thisW++; else if (w === lws) lastW++;
    weeks.set(w, (weeks.get(w) || 0) + 1);
    const k = t.area && myAreas.some(a => a.n === t.area) ? t.area : NOCAT[0]; by.set(k, (by.get(k) || 0) + 1);
  }
  let squares = 0; for (const t of tasks.values()) if (mine(t)) for (const s of t.steps) if (s.done) squares++;
  return { n: L.length, thisW, lastW, best: Math.max(0, ...weeks.values()), by, squares };
}
// the chip in the corner: a tiny waffle and how many you've served
function servedChip() { const n = served().length; return '<a class="srvd" href="#cafe" title="Waffles served. Open the café"><span class="srw">' + topIcon(unlockedAt(n).slice(-1)[0][0]) + '</span><b>' + n + '</b><span class="srl">served</span></a>'; }

/* ---------- The café storybook: cast, chapters with scripts, an animated scene player ---------- */
// Characters are drawn with their feet at (0,0), so a scene can place them anywhere
const ACT = {
  toffee: () => '<g class="tof"><ellipse cx="0" cy="-14" rx="15" ry="14" fill="#b9793d"/><path d="M-10-22h20l2 18c-6 5-18 5-24 0z" fill="#fffaf2" stroke="#e6dac8" stroke-width=".8"/><path d="M-4-22v-3h8v3" fill="none" stroke="#e6dac8"/><ellipse cx="-11" cy="-2" rx="5" ry="3" fill="#a7652f"/><ellipse cx="11" cy="-2" rx="5" ry="3" fill="#a7652f"/><g class="tofhead"><circle cx="-11" cy="-46" r="6.5" fill="#b9793d"/><circle cx="11" cy="-46" r="6.5" fill="#b9793d"/><circle cx="-11" cy="-46" r="3.4" fill="#e7b38f"/><circle cx="11" cy="-46" r="3.4" fill="#e7b38f"/><ellipse cx="0" cy="-36" rx="15.5" ry="13.5" fill="#c2814a"/><ellipse cx="-8" cy="-31" rx="2.6" ry="1.5" fill="#ec8f73" opacity=".35"/><ellipse cx="8" cy="-31" rx="2.6" ry="1.5" fill="#ec8f73" opacity=".35"/><ellipse cx="0" cy="-31" rx="6.8" ry="5.2" fill="#f3dcbc"/><g class="blink"><circle cx="-5.6" cy="-38" r="1.9" fill="#1c110a"/><circle cx="5.6" cy="-38" r="1.9" fill="#1c110a"/><circle cx="-5" cy="-38.6" r=".7" fill="#fff"/><circle cx="6.2" cy="-38.6" r=".7" fill="#fff"/></g><path d="M-2.4-33.6h4.8l-2.4 2.4z" fill="#2a1912"/><path d="M-2-29.2q2 1.4 4 0" stroke="#5a3520" stroke-width=".8" fill="none" stroke-linecap="round"/><path d="M-9-48h18l-1.5-6h-15z" fill="#fff" stroke="#e4d8c6" stroke-width=".7"/><circle cx="-6" cy="-56" r="4.5" fill="#fff" stroke="#e4d8c6" stroke-width=".7"/><circle cx="1" cy="-58" r="5" fill="#fff" stroke="#e4d8c6" stroke-width=".7"/><circle cx="7" cy="-55.5" r="4" fill="#fff" stroke="#e4d8c6" stroke-width=".7"/></g></g>',
  hedge: () => '<g class="hedge"><g class="wad"><rect x="-8" y="-5" width="3.2" height="5" rx="1.4" fill="#4a3426"/><rect x="5" y="-5" width="3.2" height="5" rx="1.4" fill="#4a3426"/></g><path d="M-17-4c0-16 9-22 18-22s18 6 18 22z" fill="#7a5a43"/><g stroke="#5b4030" stroke-width="1.5" stroke-linecap="round"><path d="M-10-14l-6-5M-5-20l-3-7M2-24v-7M9-21l4-6M14-14l6-4M17-7l6-1M5-12l3-4M-2-15l-1-5"/></g><path d="M-6-6c3-2 9-2 12 0v2h-12z" fill="#b5523a"/><rect x="-5" y="-7" width="10" height="7" rx="1.5" fill="#8b3d2c"/><path d="M-2-7q2-3 4 0" stroke="#5a2a1e" fill="none"/><ellipse cx="-16" cy="-9" rx="8" ry="7" fill="#e9cfae"/><circle cx="-19.5" cy="-11" r="1.4" fill="#1c110a"/><circle cx="-19.5" cy="-11" r="3.2" fill="none" stroke="#6b5a4a" stroke-width=".8"/><path d="M-16.3-11h-0.8" stroke="#6b5a4a" stroke-width=".8"/><circle cx="-24" cy="-8" r="1.6" fill="#3a2a20"/><path d="M-21-5q1.5 1 3 0" stroke="#a7826a" stroke-width=".7" fill="none"/></g>',
  pip: () => '<g class="pip"><g class="ears"><ellipse cx="-5" cy="-44" rx="3.6" ry="11" fill="#f4efe9" transform="rotate(-12 -5 -44)"/><ellipse cx="5" cy="-44" rx="3.6" ry="11" fill="#f4efe9" transform="rotate(14 5 -44)"/><ellipse cx="-5" cy="-44" rx="1.6" ry="7.5" fill="#f2c4cf" transform="rotate(-12 -5 -44)"/><ellipse cx="5" cy="-44" rx="1.6" ry="7.5" fill="#f2c4cf" transform="rotate(14 5 -44)"/></g><ellipse cx="0" cy="-11" rx="12" ry="11" fill="#f7f3ee"/><ellipse cx="-6" cy="-1.5" rx="5" ry="2.6" fill="#eee6dc"/><ellipse cx="6" cy="-1.5" rx="5" ry="2.6" fill="#eee6dc"/><path d="M-10-20q10 6 20 0l1 4q-11 6-22 0z" fill="#4f9a8a"/><path d="M6-17l4 9-3 1-3-8z" fill="#3f8676"/><ellipse cx="0" cy="-28" rx="10" ry="9" fill="#f7f3ee"/><circle cx="-4" cy="-29.5" r="1.5" fill="#1c110a"/><circle cx="4" cy="-29.5" r="1.5" fill="#1c110a"/><circle cx="-3.5" cy="-30" r=".5" fill="#fff"/><circle cx="4.5" cy="-30" r=".5" fill="#fff"/><path d="M-1.3-26.3h2.6l-1.3 1.4z" fill="#e89aa8"/><ellipse cx="-6.5" cy="-25.5" rx="2" ry="1.1" fill="#f2b2c0" opacity=".6"/><ellipse cx="6.5" cy="-25.5" rx="2" ry="1.1" fill="#f2b2c0" opacity=".6"/></g>',
  owl: () => '<g class="owl"><g class="wing wl"><path d="M-10-20c-6 4-7 14-3 18l4-2z" fill="#6f5238"/></g><g class="wing wr"><path d="M10-20c6 4 7 14 3 18l-4-2z" fill="#6f5238"/></g><ellipse cx="0" cy="-15" rx="11" ry="14" fill="#8a6a4a"/><ellipse cx="0" cy="-10" rx="7" ry="8" fill="#cbb08c"/><g fill="#a88b68"><path d="M-3-12l1.5 1.5 1.5-1.5M1-8l1.5 1.5 1.5-1.5M-4-6l1.5 1.5 1.5-1.5"/></g><path d="M-9-27l3 5M9-27l-3 5" stroke="#6a4e34" stroke-width="2.4" stroke-linecap="round"/><circle cx="-4.2" cy="-21" r="4" fill="#f4ead8"/><circle cx="4.2" cy="-21" r="4" fill="#f4ead8"/><g class="blink"><circle cx="-4.2" cy="-21" r="1.9" fill="#1c110a"/><circle cx="4.2" cy="-21" r="1.9" fill="#1c110a"/></g><path d="M-1.5-18h3l-1.5 2.8z" fill="#e0a040"/><path d="M-8-9h16v3h-16z" fill="#9c3b4a"/><path d="M-4-1h2v2h-2zM2-1h2v2h-2z" fill="#e0a040"/></g>',
  gerald: () => '<g class="gerald"><rect x="-15" y="-8" width="30" height="8" rx="3" fill="#4a4a52"/><path d="M-14-8c0-9 28-9 28 0z" fill="#5f5f6a"/><rect x="-3" y="-16" width="6" height="3" rx="1.5" fill="#2e2e34"/><circle cx="-5" cy="-4" r="1.2" fill="#fff"/><circle cx="5" cy="-4" r="1.2" fill="#fff"/><circle cx="-5" cy="-4" r=".6" fill="#111"/><circle cx="5" cy="-4" r=".6" fill="#111"/><path d="M-2-2q2 1.4 4 0" stroke="#ddd" stroke-width=".7" fill="none"/><g class="steam"><path d="M-5-20q-3-4 0-8M3-21q-3-4 0-8" stroke="#fff" stroke-width="1.6" fill="none" opacity=".75" stroke-linecap="round"/></g></g>',
  iron: () => '<g><rect x="-15" y="-8" width="30" height="8" rx="3" fill="#4a4a52"/><path d="M-14-8c0-9 28-9 28 0z" fill="#5c5c66"/><rect x="-3" y="-16" width="6" height="3" rx="1.5" fill="#2e2e34"/><g class="steam"><path d="M-5-20q-3-4 0-8M3-21q-3-4 0-8" stroke="#fff" stroke-width="1.6" fill="none" opacity=".75" stroke-linecap="round"/></g></g>',
  goat: () => '<g class="goat"><path d="M-6-34q-6-6-3-12M6-34q6-6 3-12" stroke="#b9a58c" stroke-width="2.4" fill="none" stroke-linecap="round"/><ellipse cx="0" cy="-12" rx="11" ry="12" fill="#efe8dc"/><path d="M-9-18q9 5 18 0l1 5q-10 5-20 0z" fill="#d97a5a"/><ellipse cx="-12" cy="-29" rx="5" ry="2.2" fill="#e6dccd" transform="rotate(-20 -12 -29)"/><ellipse cx="12" cy="-29" rx="5" ry="2.2" fill="#e6dccd" transform="rotate(20 12 -29)"/><ellipse cx="0" cy="-27" rx="8" ry="9.5" fill="#f5efe6"/><circle cx="-3.4" cy="-29" r="1.3" fill="#1c110a"/><circle cx="3.4" cy="-29" r="1.3" fill="#1c110a"/><ellipse cx="0" cy="-21" rx="4" ry="2.6" fill="#e7cdbf"/><path d="M-1.6-17q1.6 5 3.2 0z" fill="#d8ccb8"/><g transform="translate(9 -12)"><path d="M0 0l3-9M2 0l5-7M-1 0l0-10" stroke="#5b8f4a" stroke-width="1"/><circle cx="3" cy="-9" r="2" fill="#fff" stroke="#f0d860" stroke-width="1.2"/><circle cx="7" cy="-7" r="2" fill="#fff" stroke="#f0d860" stroke-width="1.2"/><circle cx="-1" cy="-10" r="2" fill="#fff" stroke="#f0d860" stroke-width="1.2"/></g></g>',
  tort: () => '<g class="tort"><ellipse cx="-14" cy="-6" rx="6" ry="4.5" fill="#9cb87a"/><circle cx="-17" cy="-7" r="1" fill="#1c110a"/><path d="M-16-11h7l-1-5h-5z" fill="#8a6b4a"/><rect x="-18" y="-12" width="11" height="1.6" rx=".8" fill="#6b5236"/><path d="M-10-2c0-12 6-16 12-16s12 4 12 16z" fill="#7d6a3e"/><g fill="none" stroke="#5c4c2a" stroke-width="1"><path d="M-4-14l6 4 6-4M2-10v8M-7-6h18"/></g><rect x="-6" y="-3" width="4" height="3" rx="1" fill="#9cb87a"/><rect x="6" y="-3" width="4" height="3" rx="1" fill="#9cb87a"/></g>',
  squir: () => '<g class="squir"><path d="M6-6c10-2 12-16 4-22c-4-3-8 0-6 4c3 4 2 10-2 12z" fill="#c0703a"/><ellipse cx="-1" cy="-8" rx="6" ry="7.5" fill="#d0844a"/><circle cx="-2" cy="-18" r="5.5" fill="#d0844a"/><path d="M-6-22l-1-4 3 2M1-22l1-4-3 2" fill="#d0844a"/><circle cx="-4" cy="-19" r="1" fill="#1c110a"/><circle cx="-7.5" cy="-17" r=".9" fill="#3a2a20"/><ellipse cx="-1" cy="-6" rx="3.2" ry="4" fill="#f0c9a0"/></g>',
  cat: () => '<g class="cat"><path d="M-9-30l3-8 4 6M9-30l-3-8-4 6" fill="#6b6b74"/><ellipse cx="0" cy="-12" rx="10" ry="12" fill="#7a7a84"/><circle cx="0" cy="-27" r="9" fill="#7a7a84"/><circle cx="-3.4" cy="-28" r="1.3" fill="#e7d36b"/><circle cx="3.4" cy="-28" r="1.3" fill="#e7d36b"/><path d="M-1-25h2l-1 1z" fill="#e89aa8"/><path d="M10-6q8-2 6-12" stroke="#7a7a84" stroke-width="3" fill="none" stroke-linecap="round"/></g>',
  duck: () => '<g class="duck"><ellipse cx="0" cy="-10" rx="11" ry="10" fill="#f4f1e6"/><circle cx="-3" cy="-24" r="7.5" fill="#f4f1e6"/><path d="M-10-24h-6l3 3h3z" fill="#f0a030"/><circle cx="-5" cy="-26" r="1.2" fill="#1c110a"/><rect x="-5" y="-1" width="3" height="2" fill="#f0a030"/><rect x="2" y="-1" width="3" height="2" fill="#f0a030"/><path d="M-4-31q4-3 8 0" stroke="#7b4a9c" stroke-width="2.4" fill="none" stroke-linecap="round"/></g>',
};
const actor = (k, x, y, cls, s) => '<g transform="translate(' + x + ' ' + y + ')' + (s ? ' scale(' + s + ')' : '') + '"><g class="mv ' + (cls || '') + '">' + ACT[k]() + '</g></g>';
// Who's who. at = waffles served when they first appear.
const CAST = [
  { k: 'toffee', name: 'Toffee', role: 'Owner, chef, dishwasher', at: 0, ch: 1, top: 'butter', bio: 'A small bear with a large waffle iron. Dry wit, soft heart. Believes every finished thing deserves a waffle, and most unfinished things deserve one too, as encouragement.', quote: 'Right. A café. How hard can it be.' },
  { k: 'hedge', name: 'Mrs Hedgehog', role: 'The first regular', at: 10, ch: 4, top: 'blue', bio: 'Retired librarian. Counts her blueberries. Has never once smiled in public, but she comes back every single day, which Toffee says is the same thing.', quote: 'Blueberries. No syrup. No conversation.' },
  { k: 'gerald', name: 'Gerald', role: 'The second waffle iron', at: 25, ch: 7, top: 'maple', bio: 'Arrived in a box with too much tape. Says nothing. Steams when pleased. Makes the crispiest edges in town and knows it.', quote: '(steams, once, meaningfully)' },
  { k: 'pip', name: 'Pip', role: 'Window seat, permanently', at: 40, ch: 9, top: 'straw', bio: 'A young rabbit who never sits still, except in the window seat, which Pip considers theirs. Wants every topping at once. Is learning patience, slowly.', quote: 'Is this seat taken? It is now.' },
  { k: 'owl', name: 'Mr Owl', role: 'The late shift', at: 60, ch: 11, top: 'honey', bio: 'A night-shift nurse. Comes in after dark for a honey waffle and complete silence. Leaves a generous tip and one approving blink.', quote: 'Honey. … Hoo.' },
  { k: 'goat', name: 'Mabel', role: 'The flower stall next door', at: 80, ch: 13, top: 'straw', bio: 'A goat in gardening gloves who pays in daisies. Puts flowers on every table, and occasionally eats one. Thinks big. Thinks festivals.', quote: 'I couldn’t help noticing you have no flowers.' },
  { k: 'cat', name: 'The queue', role: 'Word got out', at: 100, ch: 15, top: 'choc', bio: 'A cat in a hurry, a duck in a scarf, and whoever is behind them. Nobody quite knows how they heard. Toffee suspects Pip.', quote: 'Is it always this busy?' },
  { k: 'tort', name: 'Professor Tortoise', role: 'Slow and steady', at: 160, ch: 18, top: 'maple', bio: 'A very old tortoise in a tweed hat. Set off for the café some time ago. Orders one waffle and finishes it eventually. Has opinions about haste.', quote: 'Good… morning.' },
  { k: 'squir', name: 'Hazel and Nut', role: 'The squirrel twins', at: 225, ch: 21, top: 'choc', alias: ['Hazel', 'Nut'], bio: 'Twins who share everything except their waffles. Argue about toppings, agree about nothing, and always ask to try each other’s.', quote: 'Can I try yours?' },
];
// The café as one SVG stage. f = what's there; E = what enters in this scene (hidden until its cue)
function stageSVG(f, ent, night) {
  f = f || {}; const E = new Set(ent || []), has = k => f[k] || E.has(k);
  const w = (k, anim, inner) => has(k) ? (E.has(k) ? '<g class="ent ent-' + k + ' e-' + anim + '">' + inner + '</g>' : inner) : '';
  const at = (x, y, inner, s) => '<g transform="translate(' + x + ' ' + y + ')' + (s ? ' scale(' + s + ')' : '') + '">' + inner + '</g>';
  const sky = night ? 'N' : 'D', R = (n, fn) => Array.from({ length: n }, (_, i) => fn(i)).join('');
  const table = x => at(x, 168, '<ellipse cx="0" cy="-1" rx="10" ry="2" fill="#000" opacity=".1"/><rect x="-1.6" y="-17" width="3.2" height="16" fill="#6b4226"/><rect x="-7" y="-2" width="14" height="2.4" rx="1.2" fill="#6b4226"/><ellipse cx="0" cy="-18" rx="15" ry="4" fill="#9a6236"/><ellipse cx="0" cy="-19" rx="15" ry="4" fill="#b5763f"/><g fill="#8a5530"><rect x="-26" y="-16" width="3" height="16" rx="1"/><rect x="-27" y="-17" width="9" height="3" rx="1.5"/><rect x="23" y="-16" width="3" height="16" rx="1"/><rect x="18" y="-17" width="9" height="3" rx="1.5"/></g>');
  const vase = x => at(x, 149, '<path d="M-3 0h6l-1-7h-4z" fill="#7fb3d5"/><path d="M0-7l-3-6M0-7l0-8M0-7l3-6" stroke="#5b8f4a" stroke-width=".9"/><circle cx="-3" cy="-13" r="2" fill="#fff" stroke="#f0d860"/><circle cx="0" cy="-15.5" r="2" fill="#ffb3c6"/><circle cx="3" cy="-13" r="2" fill="#fff" stroke="#f0d860"/>');
  const ironAt = (x, y, copper) => at(x, y, copper ? '<g><rect x="-16" y="-8" width="32" height="8" rx="3" fill="#b8642e"/><path d="M-15-8c0-10 30-10 30 0z" fill="#d9823f"/><path d="M-9-12q4-4 9-3" stroke="#ffd7a8" stroke-width="1.4" fill="none" opacity=".8"/><rect x="-3" y="-17" width="6" height="3" rx="1.5" fill="#6b3a1a"/><g class="steam"><path d="M-5-21q-3-4 0-8M3-22q-3-4 0-8" stroke="#fff" stroke-width="1.6" fill="none" opacity=".75" stroke-linecap="round"/></g></g>' : ACT.iron());
  return '<svg class="stage-svg" viewBox="0 0 320 170" role="img" aria-label="Toffee’s café">' +
    '<defs><linearGradient id="skyD" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#bfe0f2"/><stop offset="1" stop-color="#e6f3fa"/></linearGradient><linearGradient id="skyN" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1d2246"/><stop offset="1" stop-color="#3b3f6e"/></linearGradient><pattern id="wallp" width="16" height="16" patternUnits="userSpaceOnUse"><rect width="16" height="16" fill="#f7ead6"/><path d="M0 8h16M8 0v16" stroke="#efdcc0" stroke-width=".8"/></pattern><pattern id="tilep" width="16" height="16" patternUnits="userSpaceOnUse"><rect width="16" height="16" fill="#f3e8d6"/><rect width="8" height="8" fill="#4a3a30"/><rect x="8" y="8" width="8" height="8" fill="#4a3a30"/></pattern></defs>' +
    // walls: bare first, then paint
    '<rect width="320" height="170" fill="#d9d2c8"/><g stroke="#b9b0a4" stroke-width=".8" fill="none"><path d="M40 60l6 8-3 6M250 30l-5 9 4 5M160 70l3 6"/></g>' +
    w('paint', 'wipe', '<rect width="320" height="132" fill="url(#wallp)"/><rect y="118" width="320" height="14" fill="#e8cfa8"/><path d="M0 118h320" stroke="#d8bb8e"/>') +
    '<rect class="dimmer" width="320" height="170" fill="#120c20" opacity="0"/>' +
    // floor: boards, then tiles
    '<rect y="132" width="320" height="38" fill="#e3c79f"/><path d="M0 132h320" stroke="#c9ab84"/><g stroke="#cfb08a" stroke-width=".7"><path d="M40 132l-14 38M100 132l-6 38M160 132v38M220 132l6 38M280 132l14 38"/></g>' +
    w('tiles', 'wipe', '<rect y="132" width="320" height="38" fill="url(#tilep)" opacity=".9"/><path d="M0 132h320" stroke="#a88760"/>') +
    // awning (terrace)
    w('terrace', 'drop', '<g><path d="M12 22h94l6 12H6z" fill="#fff"/>' + R(8, i => '<path d="M' + (12 + i * 12) + ' 22h6l' + (i < 4 ? -1 : 1) * 1.5 + ' 12h-6z" fill="#d9534f"/>') + '<path d="M6 34q6 5 12 0t12 0 12 0 12 0 12 0 12 0 12 0 12 0 12 0" fill="#d9534f"/></g>') +
    // window
    '<g transform="translate(20 34)"><rect width="78" height="60" rx="6" fill="url(#sky' + sky + ')"/><g class="skyN"><rect width="78" height="60" rx="6" fill="url(#skyN)"/><circle cx="58" cy="16" r="7" fill="#f6efc9"/><circle cx="61" cy="14" r="6" fill="#2a2e58"/><g fill="#fff"><circle cx="14" cy="12" r=".9"/><circle cx="30" cy="22" r=".7"/><circle cx="44" cy="9" r=".8"/><circle cx="20" cy="40" r=".6"/></g></g><g class="skyD"><circle cx="58" cy="16" r="7" fill="#fff6c9"/><path d="M8 48q10-8 20 0t20 0" stroke="#fff" stroke-width="4" fill="none" opacity=".7"/></g>' +
    w('winter', 'fade', '<g><rect width="78" height="60" rx="6" fill="#dfe9f2" opacity=".55"/><path d="M0 52q20-6 39 0t39 0v8H0z" fill="#fff"/><g class="snow" fill="#fff">' + R(12, i => '<circle cx="' + (5 + i * 6.3) + '" cy="' + ((i * 17) % 40) + '" r="1.1" style="--i:' + i + '"/>') + '</g></g>') +
    '<rect width="78" height="60" rx="6" fill="none" stroke="#a88760" stroke-width="3.5"/><path d="M39 0v60M0 30h78" stroke="#a88760" stroke-width="2.4"/><rect x="-4" y="58" width="86" height="6" rx="2" fill="#b39069"/></g>' +
    w('plants', 'rise', '<g>' + at(28, 92, '<path d="M-5 0h10l-1-7h-8z" fill="#c8693a"/><path d="M0-7q-8-6-9-14M0-7q-2-10 2-16M0-7q6-6 10-12M0-7q-6-2-10-4M0-7q7-1 11-6" stroke="#4f9a4a" stroke-width="2" fill="none" stroke-linecap="round"/>') + at(44, 92, '<path d="M-4 0h8l-1-6h-6z" fill="#e8c9a0"/><ellipse cx="0" cy="-9" rx="5" ry="4" fill="#7bb66a"/><ellipse cx="-3" cy="-11" rx="2.5" ry="3" fill="#8fc47c"/><ellipse cx="3" cy="-11" rx="2.5" ry="3" fill="#8fc47c"/><circle cx="0" cy="-14" r="1.6" fill="#ff8fab"/>') + '</g>') +
    w('music', 'rise', at(62, 92, '<rect x="-9" y="-6" width="18" height="6" rx="1.5" fill="#7a4b2a"/><ellipse cx="-1" cy="-6.6" rx="6" ry="1.6" fill="#1c1c1c"/><path d="M6-6l-3-6" stroke="#ccc" stroke-width="1"/><path d="M3-12h6" stroke="#ccc" stroke-width="1.6"/><g class="notes" fill="#7a4b2a"><text x="-4" y="-16" style="--i:0">♪</text><text x="4" y="-22" style="--i:1">♫</text></g>')) +
    // door + bell
    '<g transform="translate(276 44)"><rect width="38" height="88" rx="3" fill="#7a4b2a"/><g class="doorp"><rect x="2" y="2" width="34" height="86" rx="2" fill="#9a6236"/><rect x="8" y="8" width="22" height="28" rx="3" fill="url(#sky' + sky + ')" opacity=".9"/><circle cx="8" cy="50" r="2" fill="#e8c15a"/></g>' +
    w('winter', 'fade', '<g transform="translate(19 46)"><circle r="8" fill="none" stroke="#3f7a3a" stroke-width="4"/><circle cx="-4" cy="4" r="1.4" fill="#d9534f"/><circle cx="5" cy="2" r="1.4" fill="#d9534f"/><path d="M-3 7l3 3 3-3" fill="#d9534f"/></g>') +
    '<g class="bell" transform="translate(-6 4)"><path d="M0 0v4" stroke="#8a6a3a"/><path d="M-4 10c0-5 8-5 8 0z" fill="#e8c15a"/><circle cx="0" cy="10.5" r="1.2" fill="#b88a2a"/></g><text x="19" y="-4" text-anchor="middle" class="opn">' + (night ? 'open late' : 'open') + '</text></g>' +
    '<g class="shutter"><rect x="0" y="0" width="320" height="132" fill="#8f8a85"/><g stroke="#77726d" stroke-width="2">' + R(12, i => '<path d="M0 ' + (i * 11 + 6) + 'h320"/>') + '</g></g>' +
    // sign
    (has('sign') ? w('sign', 'drop', '<g class="signrot"><path d="M134 4v8M194 4v8" stroke="#6b4a2a"/><rect x="118" y="10" width="92" height="25" rx="6" fill="#6b3f1f"/><text x="164" y="27.5" text-anchor="middle" class="signtx">Toffee’s</text></g>') : '<g><rect x="132" y="14" width="64" height="18" rx="4" fill="none" stroke="#b9ab96" stroke-dasharray="3 3"/><text x="164" y="26" text-anchor="middle" class="soon">opening soon</text></g>') +
    w('lights', 'lights', '<g class="lightsg"><path d="M8 14 Q160 30 312 14" stroke="#7a6048" stroke-width=".8" fill="none"/>' + R(11, i => '<circle cx="' + (20 + i * 28) + '" cy="' + (17 + Math.sin(i / 10 * Math.PI) * 6).toFixed(1) + '" r="2.8" style="--i:' + i + '"/>') + '</g>') +
    w('winter', 'fade', '<path d="M8 40 Q60 50 112 40" stroke="#3f7a3a" stroke-width="5" fill="none" stroke-linecap="round"/>') +
    w('fest', 'drop', '<g>' + [[210, 36, 274, 52], [104, 44, 118, 30]].map(([x1, y1, x2, y2]) => '<path d="M' + x1 + ' ' + y1 + 'L' + x2 + ' ' + y2 + '" stroke="#7a6048" stroke-width=".7"/>' + R(5, i => { const t = (i + .5) / 5, x = x1 + (x2 - x1) * t, y = y1 + (y2 - y1) * t; return '<path d="M' + (x - 3).toFixed(1) + ' ' + y.toFixed(1) + 'h6l-3 6z" fill="' + ['#ff6b9a', '#5bc0eb', '#ffd23f', '#7bd389', '#e8a23a'][i] + '"/>'; })).join('') + '</g>') +
    w('chand', 'drop', at(245, 0, '<path d="M0 0v12" stroke="#8a6a3a" stroke-width="1.2"/><path d="M-14 18q14 8 28 0" stroke="#c9a04a" stroke-width="2" fill="none"/><path d="M0 12v10" stroke="#c9a04a" stroke-width="2"/>' + R(5, i => '<g transform="translate(' + (-14 + i * 7) + ' ' + (i === 0 || i === 4 ? 16 : i === 2 ? 22 : 20) + ')"><rect x="-1.5" y="-4" width="3" height="4" fill="#c9a04a"/><circle cy="-6" r="2.4" class="bulb"/></g>'))) +
    w('books', 'drop', at(222, 64, '<rect x="0" y="0" width="50" height="3" rx="1" fill="#8a5530"/>' + R(9, i => '<rect x="' + (2 + i * 5.2) + '" y="' + (-14 + (i % 3) * 2) + '" width="4.4" height="' + (14 - (i % 3) * 2) + '" rx=".8" fill="' + ['#c0504d', '#4f81bd', '#9bbb59', '#e8a23a', '#8064a2', '#4bacc6', '#c0504d', '#f79646', '#4f81bd'][i] + '"/>'))) +
    // window seat, Pip, owl
    w('seat', 'rise', '<g><rect x="16" y="104" width="86" height="12" rx="5" fill="#d98a6a"/><rect x="16" y="112" width="86" height="20" rx="3" fill="#b5694c"/><circle cx="30" cy="104" r="6" fill="#f2c9a0"/></g>') +
    (has('pip') ? actor('pip', 62, 108, E.has('pip') ? 'ent ent-pip' : '') : '') +
    (has('owl') ? actor('owl', 84, 96, E.has('owl') ? 'ent ent-owl' : '', .9) : '') +
    // Toffee, the counter and what's on it
    '<g transform="translate(184 110)"><g class="mv tofmv">' + ACT.toffee() + '</g></g>' +
    w('appr', 'rise', at(262, 108, '<g class="mv">' + ACT.pip() + '<path d="M-7-40h14l-1-5h-12z" fill="#fff" stroke="#e4d8c6" stroke-width=".6"/><circle cx="-3" cy="-47" r="3.5" fill="#fff" stroke="#e4d8c6" stroke-width=".6"/><circle cx="3" cy="-47.5" r="3.5" fill="#fff" stroke="#e4d8c6" stroke-width=".6"/></g>', .72)) +
    '<rect x="116" y="100" width="148" height="32" rx="5" fill="#8a5530"/><rect x="112" y="96" width="156" height="8" rx="4" fill="#a8693c"/><g stroke="#7a4826" opacity=".5"><path d="M150 104v28M190 104v28M230 104v28"/></g>' +
    w('coffee', 'pop', at(124, 96, '<rect x="-8" y="-20" width="16" height="20" rx="2" fill="#c9ccd2"/><rect x="-8" y="-22" width="16" height="4" rx="2" fill="#a9adb5"/><rect x="-4" y="-12" width="8" height="2" fill="#6b6f78"/><rect x="-3" y="-6" width="6" height="5" rx="1" fill="#fff"/><circle cx="5" cy="-16" r="1.2" fill="#d9534f"/><g class="steam brew"><path d="M0-30q-3-4 0-8" stroke="#fff" stroke-width="1.4" fill="none" opacity=".8"/></g>')) +
    (f.copper ? '' : '<g transform="translate(150 96)" class="iron1">' + ACT.iron() + '</g>') + w('copper', 'pop', ironAt(150, 96, 1)) +
    (has('cake') || has('tower') ? '' : at(212, 92, '<ellipse cx="0" cy="4" rx="10" ry="3" fill="#fff" stroke="#e4d8c6"/><ellipse cx="0" cy="1" rx="10" ry="3" fill="#fff" stroke="#e4d8c6"/>')) +
    (has('tower') ? '' : w('cake', 'pop', at(212, 96, '<rect x="-1" y="-4" width="2" height="4" fill="#d6c7b0"/><ellipse cx="0" cy="-4" rx="10" ry="2" fill="#fff" stroke="#e4d8c6"/><rect x="-7" y="-11" width="14" height="7" rx="2" fill="#e8b56a"/><path d="M-7-11h14" stroke="#fff6dc" stroke-width="2"/><path d="M-11-4c0-14 22-14 22 0" fill="#e8f4fa" opacity=".45" stroke="#cfe3ee"/><circle cx="0" cy="-17" r="1.4" fill="#cfe3ee"/>'))) +
    w('tower', 'rise', at(212, 96, '<g class="tw">' + R(5, i => '<rect x="' + (-13 + i) + '" y="' + (-8 - i * 7) + '" width="' + (26 - i * 2) + '" height="6" rx="2.5" fill="' + (i === 4 ? '#f4c542' : '#e2a95a') + '" stroke="#b96d22" stroke-width=".6"/>') + '<path d="M2-44l1.2 2.4 2.6.6-2 1.6.6 2.6-2.4-1.4-2.4 1.4.6-2.6-2-1.6 2.6-.6z" fill="#fff6c9"/></g>')) +
    (E.has('box') ? '<g class="ent ent-box e-slide"><g class="boxg" transform="translate(240 96)"><rect x="-14" y="-22" width="28" height="22" rx="2" fill="#c9a06a" stroke="#a07a48"/><path d="M-14-14h28M-3-22v22M3-22v22" stroke="#e8d9b5" stroke-width="2"/></g></g>' : '') +
    w('gerald', 'pop', at(240, 96, ACT.gerald())) + w('iron3', 'drop', at(240, 80, '<rect x="-14" y="-1" width="28" height="3" rx="1" fill="#8a5530"/>' + ACT.iron().replace('#5c5c66', '#7a6fa0').replace('#4a4a52', '#5e5480'))) +
    '<g class="plate-out" transform="translate(240 96)"><ellipse cx="0" cy="-2" rx="9" ry="2.6" fill="#fff" stroke="#e4d8c6"/><rect x="-6" y="-7" width="12" height="5" rx="1.6" fill="#e2a95a"/><g fill="#4a5fc1"><circle cx="-3" cy="-7.6" r="1.4"/><circle cx="0" cy="-8" r="1.4"/><circle cx="3" cy="-7.6" r="1.4"/></g></g>' +
    // floor level: tables, guests
    w('tables', 'rise', '<g>' + table(150) + table(214) + '</g>') + w('flowers', 'pop', '<g>' + vase(150) + vase(214) + '</g>') +
    (has('hedge') ? actor('hedge', 268, 140, E.has('hedge') ? 'ent ent-hedge' : '') : '') +
    w('mabel', 'slide', at(120, 168, '<g class="mv">' + ACT.goat() + '</g>', .9)) +
    w('squir', 'slide', '<g>' + at(236, 168, '<g class="mv">' + ACT.squir() + '</g>', .85) + at(250, 168, '<g class="mv sq2">' + ACT.squir() + '</g>', .78) + '</g>') +
    (has('tort') || has('tortoise') ? actor('tort', 92, 170, E.has('tortoise') ? 'ent ent-tortoise' : '', .9) : '') +
    w('queue', 'slide', '<g class="qg">' + actor('cat', 292, 140, '', .85) + actor('duck', 312, 140, '', .85) + '</g>') +
    w('winter', 'fade', '<g class="snowfall" fill="#fff">' + R(14, i => '<circle cx="' + (282 + (i * 7) % 30) + '" cy="' + (54 + (i * 11) % 30) + '" r=".9" style="--i:' + i + '"/>') + '</g>') +
    '<g class="coin" transform="translate(120 94)"><circle r="3.2" fill="#e8c15a" stroke="#b88a2a"/></g>' +
    '<g class="confetti">' + R(24, i => '<rect x="' + (20 + (i * 53) % 280) + '" y="-6" width="3" height="6" rx="1" fill="' + ['#ff6b9a', '#5bc0eb', '#ffd23f', '#7bd389', '#e8a23a'][i % 5] + '" style="--i:' + i + '"/>') + '</g>' +
    '</svg>';
}
// a chapter's stage: everything from before it, plus what enters now
function chStage(i) { const c = CH[i], before = i ? flagsAt(i - 1) : {}; return stageSVG(before, [...c.adds, ...(c.extra || [])], c.night); }
let cine = null;
function playChapter(i) {
  const c = CH[i]; if (!c) return;
  document.querySelector('.cine')?.remove();
  const el = document.createElement('div'); el.className = 'cine'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', 'Chapter ' + (i + 1) + ': ' + c.title);
  el.innerHTML = '<div class="cbox"><div class="chd"><span><small>Chapter ' + (i + 1) + ' · ' + ({ open: 'Milestone', fix: 'Fixing up', kit: 'New kit', seat: 'More seats', guest: 'New customer' })[c.kind] + '</small><b>' + esc(c.title) + '</b></span><button class="btn sm ghost" data-act="cinex" aria-label="Close">Close</button></div><div class="stage" data-act="cinenext"></div><div class="cap"><span class="who"></span><p class="line"></p></div><div class="cctl"><button class="cbt" data-act="cineprev" aria-label="Back">‹</button><span class="dots">' + c.beats.map(() => '<i></i>').join('') + '</span><button class="cbt" data-act="cineplay" aria-label="Pause">❚❚</button><button class="cbt" data-act="cinenext" aria-label="Next">›</button></div></div>';
  document.body.append(el);
  cine = { i, k: -1, el, timer: null, playing: !matchMedia('(prefers-reduced-motion: reduce)').matches };
  cineStage(); cineGo(0);
}
function cineStage() { const c = CH[cine.i], st = cine.el.querySelector('.stage'); st.className = 'stage' + (c.pre ? ' ' + c.pre : '') + (c.night ? ' night' : ''); st.innerHTML = chStage(cine.i); return st; }
function cue(stage, list) { (list || '').split(' ').filter(Boolean).forEach(x => x.startsWith('in-') ? stage.querySelectorAll('.ent-' + x.slice(3)).forEach(e => e.classList.add('shown')) : stage.classList.add(x)); }
function cineGo(k) {
  if (!cine) return; const c = CH[cine.i]; clearTimeout(cine.timer);
  if (k >= c.beats.length) { cine.el.querySelector('.cctl').innerHTML = '<button class="btn sm" data-act="cinereplay">Watch again</button>' + (CH[cine.i + 1] && chapterAt(served().length) > cine.i ? '<button class="btn go sm" data-act="cinech" data-i="' + (cine.i + 1) + '">Next chapter ›</button>' : '<button class="btn go sm" data-act="cinex">Back to the café</button>'); return; }
  k = Math.max(0, k);
  let stage = cine.el.querySelector('.stage');
  if (k < cine.k) { stage = cineStage(); stage.classList.add('skip'); for (let j = 0; j < k; j++) cue(stage, c.beats[j][2]); void stage.offsetWidth; requestAnimationFrame(() => requestAnimationFrame(() => stage.classList.remove('skip'))); }
  cine.k = k; const [who, line, cues] = c.beats[k];
  cue(stage, cues);
  const W = cine.el.querySelector('.who'), L = cine.el.querySelector('.line'), ch = CAST.find(x => x.name === who || (x.alias || []).includes(who));
  W.textContent = who; W.className = 'who' + (who ? ' on' : '') + (ch ? ' w-' + ch.k : '');
  L.textContent = line; L.className = 'line' + (who ? ' said' : ' told'); L.style.animation = 'none'; void L.offsetWidth; L.style.animation = '';
  cine.el.querySelectorAll('.dots i').forEach((d, j) => d.className = j < k ? 'past' : j === k ? 'now' : '');
  if (cine.playing) cine.timer = setTimeout(() => cineGo(cine.k + 1), 1600 + line.length * 38);
}
function cineClose() { if (!cine) return; clearTimeout(cine.timer); cine.el.remove(); cine = null; }
function cineAct(a, b) {
  if (a === 'cinex') return cineClose();
  if (a === 'cinenext') return cineGo(cine.k + 1);
  if (a === 'cineprev') return cineGo(cine.k - 1);
  if (a === 'cineplay') { cine.playing = !cine.playing; b.textContent = cine.playing ? '❚❚' : '▶'; b.setAttribute('aria-label', cine.playing ? 'Pause' : 'Play'); if (cine.playing) cineGo(cine.k + 1); else clearTimeout(cine.timer); return; }
  if (a === 'cinereplay') return playChapter(cine.i);
  if (a === 'cinech') return playChapter(+b.dataset.i);
}
const portrait = (k, locked) => '<svg viewBox="-30 -66 60 70" class="port' + (locked ? ' locked' : '') + '" aria-hidden="true">' + (k === 'cat' ? '<g transform="translate(-10 0) scale(.85)">' + ACT.cat() + '</g><g transform="translate(14 0) scale(.85)">' + ACT.duck() + '</g>' : k === 'squir' ? '<g transform="translate(-8 0) scale(1.4)">' + ACT.squir() + '</g><g transform="translate(14 0) scale(1.2)">' + ACT.squir() + '</g>' : '<g transform="' + (k === 'gerald' ? 'translate(0 -16) scale(1.5)' : k === 'hedge' ? 'translate(2 -6) scale(1.3)' : k === 'owl' ? 'translate(0 -4) scale(1.5)' : k === 'tort' ? 'translate(2 -14) scale(1.8)' : k === 'goat' ? 'scale(1.3)' : 'scale(1)') + '">' + ACT[k]() + '</g>') + '</svg>';
let cafeMsg = null;
function renderCafe() {
  const S = cafeStats(), ch = chapterAt(S.n), C = CHAPTERS[ch], nx = CHAPTERS[ch + 1];
  const prog = nx ? Math.round((S.n - C[0]) / (nx[0] - C[0]) * 100) : 100;
  const regs = REGULARS.filter(r => S.n >= r[0]);
  const msg = cafeMsg || (regs.length ? pickLine(regs[hashN(today()) % regs.length][3]) : 'No regulars yet. Toffee is practising his “welcome” face.');
  const hero = '<section class="cafe card rise" style="--i:0"><div class="stage still' + '' + '">' + stageSVG(flagsAt(ch), [], false) + '<button class="playb" data-act="cinech" data-i="' + ch + '" aria-label="Play chapter ' + (ch + 1) + '"><svg viewBox="0 0 24 24"><path d="M8 5.5v13l10.5-6.5z"/></svg>Play chapter ' + (ch + 1) + '</button></div><div class="chap"><small>Chapter ' + (ch + 1) + ' of ' + CHAPTERS.length + '</small><b>' + esc(C[1]) + '</b><p>' + esc(C[2]) + '</p>' + (nx ? '<div class="chbar"><i style="width:' + prog + '%"></i></div><span class="meta">' + (nx[0] - S.n) + ' more waffle' + (nx[0] - S.n === 1 ? '' : 's') + ' until chapter ' + (ch + 2) + '</span>' : '<span class="meta">Every chapter open. The café is a legend.</span>') + '</div><p class="cmsg">' + esc(msg) + '</p></section>';
  const book = '<h3 class="sh rise" style="--i:1">The story so far <span class="shs">tap a chapter to watch it</span></h3><ol class="book rise" style="--i:2">' + CHAPTERS.map((x, i) => { const open = i <= ch, cur2 = i === ch, st = CH[i]; return '<li class="bk' + (open ? ' open' : ' shut') + (cur2 ? ' cur' : '') + '">' + (open ? '<button class="bkb" data-act="cinech" data-i="' + i + '">' : '<div class="bkb">') + '<span class="bkn">' + (i + 1) + '</span><span class="bkt"><i class="bkk k-' + st.kind + '">' + ({ open: 'Milestone', fix: 'Fixing up', kit: 'New kit', seat: 'More seats', guest: 'New customer' })[st.kind] + '</i><b>' + (open ? esc(x[1]) : 'Locked') + '</b><small>' + (open ? esc(x[2]) : esc(st.teaser || '')) + '</small>' + (open ? '' : '<em>Unlocks at ' + x[0] + ' waffles · ' + (x[0] - S.n) + ' to go</em>') + '</span><span class="bkp">' + (open ? '<svg viewBox="0 0 24 24"><path d="M8 5.5v13l10.5-6.5z"/></svg>' : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>') + '</span>' + (open ? '</button>' : '</div>') + '</li>'; }).join('') + '</ol>';
  const cast = '<h3 class="sh rise" style="--i:3">Customers <span class="shs">' + CAST.filter(c => S.n >= c.at).length + ' of ' + CAST.length + ' met</span></h3><div class="castg rise" style="--i:4">' + CAST.map(c => { const met = S.n >= c.at; return '<button class="who-card' + (met ? '' : ' locked') + '" data-act="' + (met ? 'castopen' : 'castlock') + '" data-k="' + c.k + '">' + portrait(c.k, !met) + '<b>' + (met ? esc(c.name) : '???') + '</b><small>' + (met ? esc(c.role) : 'Arrives in chapter ' + c.ch) + '</small></button>'; }).join('') + '</div>';
  return hero + book + cast + brunchCard(true) + cafeRecord(S) ;
}
function cafeRecord(S) {
  const A = [...areasT(), NOCAT], maxBy = Math.max(1, ...S.by.values());
  const cats = [...S.by.entries()].sort((a, b) => b[1] - a[1]).map(([k, v]) => { const a = A.find(x => x[0] === k) || NOCAT; return '<div class="rbar" style="--h:' + a[1] + '"><span>' + esc(k) + '</span><i style="width:' + Math.max(4, v / maxBy * 100) + '%"></i><b>' + v + '</b></div>'; }).join('');
  const rec = '<h3 class="sh rise" style="--i:5">Your record</h3><section class="rec card rise" style="--i:6"><div class="rbig"><b>' + S.n + '</b><span>waffles served to date</span></div><div class="rgrid"><div><b>' + S.thisW + '</b><span>this week</span></div><div><b>' + S.lastW + '</b><span>last week</span></div><div><b>' + S.best + '</b><span>best week</span></div><div><b>' + S.squares + '</b><span>squares ticked</span></div></div>' + (cats ? '<h4>By category</h4><div class="rbars">' + cats + '</div>' : '') + '</section>';
  const shelf = '<h3 class="sh rise" style="--i:7">Topping shelf <span class="shs">' + unlockedAt(S.n).length + ' of ' + TOPS.length + '</span></h3><div class="shelf card rise" style="--i:8">' + TOPS.map(x => { const ok = S.n >= x[2]; return '<button class="jar' + (ok ? ' ok' : '') + '" data-act="' + (ok ? 'tryTop' : 'lockTop') + '" data-k="' + x[0] + '" title="' + esc(x[1] + (ok ? ': ' + x[3] + '. Tap to watch.' : ': unlocks at ' + x[2] + ' waffles')) + '">' + (ok ? topIcon(x[0]) : '<span class="lock">' + x[2] + '</span>') + '<small>' + x[1] + '</small></button>'; }).join('') + '</div><p class="meta mhelp">Each finished task is a waffle served. New toppings and chapters unlock as you go, and nothing ever goes down.</p>';
  return rec + shelf;
}
function castSheet(k) {
  const c = CAST.find(x => x.k === k); if (!c) return;
  const lines = (REGULARS.find(r => r[1] === c.name) || [0, 0, 0, []])[3];
  $('#sheet').innerHTML = '<div class="hd"><span class="meta">Customer</span><button class="btn sm ghost" data-act="close">Close</button></div><div class="castd"><div class="castp">' + portrait(c.k) + '</div><h2 class="castn">' + esc(c.name) + '</h2><p class="meta">' + esc(c.role) + ' · first seen in chapter ' + c.ch + '</p><blockquote>“' + esc(c.quote) + '”</blockquote><p>' + esc(c.bio) + '</p><div class="castf"><span>Favourite</span>' + topIcon(c.top) + '<b>' + esc(TOPS.find(t => t[0] === c.top)[1]) + '</b></div>' + (lines.length ? '<h2>Overheard</h2><ul class="log">' + lines.map(l => '<li>' + esc(l) + '</li>').join('') + '</ul>' : '') + '<div class="acts"><button class="btn go sm" data-act="cinech" data-i="' + (c.ch - 1) + '">Watch their chapter</button></div></div>';
}
// Sunday brunch: a look back at the week. On Home on Sundays, always on the café page.
function brunchCard(always) {
  const T = today(), dow = pd(T).getDay(), ws = weekStart(T);
  if (!always && (dow !== 0 || localStorage.getItem('waffle.brunch') === ws)) return '';
  const wk = served().filter(t => weekStart(ds(new Date(t.doneAt || now()))) === ws);
  if (!wk.length && !always) return '';
  const by = new Map(); wk.forEach(t => { const k = t.area || ''; by.set(k, (by.get(k) || 0) + 1); });
  const top = [...by.entries()].filter(([k]) => k).sort((a, b) => b[1] - a[1])[0];
  const line = !wk.length ? 'Nothing served yet this week. The week is young.' : wk.length + ' waffle' + (wk.length === 1 ? '' : 's') + ' this week' + (top ? ', ' + top[1] + ' of them ' + top[0] + '.' : '.') + ' ' + (wk.length >= 6 ? 'Someone’s been busy. I’ve saved you the good syrup.' : wk.length >= 3 ? 'A respectable week. I approve, quietly.' : 'Small weeks count too.');
  return '<section class="brunch card rise" style="--i:1"><div class="bt"><b>' + (dow === 0 ? 'Sunday brunch' : 'This week so far') + '</b>' + (always ? '' : '<button class="lnk" data-act="brunchx">Close</button>') + '</div><div class="btable">' + wk.slice(-10).map(t => '<span title="' + esc(t.title) + '">' + topIcon(toppingFor(t)) + '</span>').join('') + (wk.length ? '' : '<span class="empty-plate"></span>') + '</div><p>' + esc(line) + '</p></section>';
}

// Topping animations on the serve card: each topping lands its own way
function topFx(k) {
  const R = (n, f) => Array.from({ length: n }, (_, i) => f(i)).join('');
  const ic = (x, y, d, extra) => '<i style="--x:' + x + 'px;--y:' + y + 'px;--d:' + d + 'ms' + (extra || '') + '">' + topIcon(k) + '</i>';
  switch (k) {
    case 'butter': return '<div class="fx fx-butter">' + ic(0, -6, 700) + '</div>';
    case 'honey': return '<div class="fx fx-honey"><svg viewBox="0 0 120 70"><path d="M10 12 L30 50 L48 14 L66 52 L84 16 L104 50"/></svg></div>';
    case 'blue': return '<div class="fx fx-drop fx-bounce">' + R(6, i => ic([-34, -12, 10, 30, -22, 20][i], [-10, 8, -14, 6, 22, 20][i], 650 + i * 110)) + '</div>';
    case 'straw': return '<div class="fx fx-fan">' + R(5, i => ic(-8 + i * 4, -4, 650 + i * 100, ';--r:' + (-50 + i * 25) + 'deg')) + '</div>';
    case 'banana': return '<div class="fx fx-hop">' + R(5, i => ic(-36 + i * 18, (i % 2 ? 6 : -8), 650 + i * 140)) + '</div>';
    case 'choc': return '<div class="fx fx-rain">' + R(10, i => ic(-40 + (i * 37) % 80, -20 + (i * 23) % 44, 600 + i * 70)) + '</div>';
    case 'cream': return '<div class="fx fx-cream"><svg viewBox="0 0 60 60"><path d="M10 46c0-10 40-10 40 0M14 38c2-10 30-10 32 0M20 30c2-9 18-9 20 0M26 22c2-6 8-6 8-12"/></svg>' + ic(10, -34, 1500) + '</div>';
    case 'sprink': return '<div class="fx fx-sprink">' + R(26, i => '<b style="--x:' + ((i * 41) % 110 - 55) + 'px;--y:' + ((i * 29) % 70 - 30) + 'px;--d:' + (600 + (i * 37) % 600) + 'ms;--c:' + ['#ff6b9a', '#5bc0eb', '#ffd23f', '#7bd389', '#9b5de5', '#ff8c42'][i % 6] + ';--r:' + (i * 47 % 180) + 'deg"></b>') + '</div>';
    case 'maple': return '<div class="fx fx-maple">' + ic(0, -10, 900) + '</div>';
    case 'ice': return '<div class="fx fx-ice">' + ic(0, -12, 700) + '</div>';
    case 'sugar': return '<div class="fx fx-sugar">' + R(30, i => '<b style="--x:' + ((i * 37) % 110 - 55) + 'px;--y:' + ((i * 53) % 60 - 24) + 'px;--d:' + (500 + (i * 61) % 900) + 'ms"></b>') + '</div>';
    case 'gold': return '<div class="fx fx-gold"><span class="shine"></span></div>';
  }
  return '';
}
function serveCard(t, k, title, sub) {
  const done = { ...t, done: true, steps: t.steps.map(s => ({ ...s, done: true })) };
  const el = document.createElement('div'); el.className = 'serve sv-' + k; el.setAttribute('role', 'status');
  el.innerHTML = '<div class="sv"><div class="svplate"><span class="svw">' + waffle({ ...done, done: false }, 110) + '</span>' + (k === 'maple' || k === 'honey' ? '' : '<svg class="svsyrup" viewBox="0 0 120 40"><path d="M14 8c14 10 26-6 40 4s22-8 36 2 16 0 18 2"/></svg>') + topFx(k) + '</div><b>' + esc(title) + '</b><span>' + sub + '</span></div>';
  return el;
}
function serve(t) {
  const k = toppingFor({ ...t, done: true }), name = TOPS.find(x => x[0] === k)[1];
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return showToast(t.title + ': served with ' + name.toLowerCase(), true);
  document.querySelector('.serve')?.remove();
  const el = serveCard(t, k, 'Waffle served', esc(t.title) + ' · ' + esc(name.toLowerCase()));
  el.onclick = () => el.remove(); document.body.append(el); setTimeout(() => el.classList.add('out'), 2300); setTimeout(() => el.remove(), 2700);
}
// After a finish: did that waffle open a new topping or chapter? Toffee brings it out.
function afterServe(before) {
  const n = served().length, newTop = TOPS.find(x => x[2] > before && x[2] <= n), newCh = CHAPTERS.findIndex(x => x[0] > before && x[0] <= n);
  if (newTop) setTimeout(() => unlockCard(newTop, newCh >= 0 ? CHAPTERS[newCh] : null), 2800);
  else if (newCh >= 0) setTimeout(() => chapterCard(newCh), 2800);
  else { const regs = REGULARS.filter(r => n >= r[0]); if (regs.length && hashN(n) % 4 === 0) setTimeout(() => buddySay(pickLine(regs[n % regs.length][3])), 2500); else setTimeout(() => buddySay(pickLine(QUIPS.finish)), 2500); }
}
function chapterCard(i) {
  document.querySelector('.serve')?.remove();
  const el = document.createElement('div'); el.className = 'serve unlock'; el.setAttribute('role', 'status');
  el.innerHTML = '<div class="sv chnew"><small class="newon">New chapter at the café</small><div class="stage still mini">' + stageSVG(flagsAt(i), [], CH[i].night) + '</div><b>Chapter ' + (i + 1) + ': ' + esc(CHAPTERS[i][1]) + '</b><span>' + esc(CHAPTERS[i][2]) + '</span><div class="acts"><button class="btn go sm" data-act="cinech" data-i="' + i + '">Watch it</button><button class="btn sm ghost" data-act="svx">Later</button></div></div>';
  el.onclick = e => { if (e.target === el) el.remove(); }; document.body.append(el);
}
function unlockCard(x, chap) {
  document.querySelector('.serve')?.remove();
  const el = document.createElement('div'); el.className = 'serve unlock'; el.setAttribute('role', 'status');
  el.innerHTML = '<div class="sv"><small class="newon">New on the menu</small><span class="ubig">' + topIcon(x[0]) + '</span><b>' + x[1] + '</b><span>' + esc(pickLine(['Try not to finish everything at once.', 'I tested it. Extensively. For quality.', 'Fresh from the back. Don’t tell Mrs Hedgehog.'])) + '</span>' + (chap ? '<span class="uch">And a new café chapter: ' + chap[1] + '</span>' : '') + '<div class="acts"><button class="btn go sm" data-act="tryTop" data-k="' + x[0] + '">Watch it</button>' + (chap ? '<button class="btn sm" data-act="cinech" data-i="' + CHAPTERS.indexOf(chap) + '">Play chapter</button>' : '') + '<button class="btn sm ghost" data-act="svx">Lovely</button></div></div>';
  el.onclick = e => { if (e.target === el) el.remove(); }; document.body.append(el);
  const bd = $('#buddy'); if (bd) { bd.classList.remove('cheer'); void bd.offsetWidth; bd.classList.add('cheer'); }
}
function tryTop(k) {
  document.querySelector('.serve')?.remove();
  const x = TOPS.find(y => y[0] === k), demo = { id: 'demo', title: x[1], steps: Array.from({ length: 9 }, () => ({ done: true })) };
  const el = serveCard(demo, k, x[1], esc(x[3]) + '.'); el.onclick = () => el.remove(); document.body.append(el);
  if (k === 'ice') { const bd = $('#buddy'); bd?.classList.add('lick'); setTimeout(() => bd?.classList.remove('lick'), 2200); }
  setTimeout(() => el.classList.add('out'), 2600); setTimeout(() => el.remove(), 3000);
}
// Toffee eats along with you: one bite per step ticked today, the whole waffle when today's plate is clear
function buddyBites() {
  const bd = $('#buddy'); if (!bd) return;
  const w = wins(today()).length, left = todayTodo().length;
  bd.dataset.bites = Math.min(4, w); bd.classList.toggle('full', w > 0 && !left);
}
function chomp() { const bd = $('#buddy'); if (!bd) return; bd.classList.remove('chomp'); void bd.offsetWidth; bd.classList.add('chomp'); setTimeout(() => { bd.classList.remove('chomp'); buddyBites(); }, 900); }

/* ---------- sheets ---------- */
function openSheet(id) { if (id !== openId) { schedOpen = null; addAt = ''; addAfter = false; stepOpen = null; metaOpen = null; } openId = id; delArm = false; renderSheet(); $('#scrim').hidden = false; }
function closeSheet() { openId = null; $('#scrim').hidden = true; render(); }
// Calendar: a private feed that Google Calendar subscribes to. Dated tasks and follow-up days appear as all-day events.
const calUrl = tok => location.origin + '/api/calendar?t=' + tok;
const gpill = (on, yes, no) => ' <span class="gpill' + (on ? ' on' : '') + '">' + (on ? yes : no) + '</span>';
function calBox() {
  const tok = profile?.calendar;
  if (!tok) return '<p class="meta">Show your dated tasks and follow-up days in Google Calendar. They update on their own.</p><div class="acts"><button class="btn go sm" data-act="calmake">Connect Google Calendar</button></div>';
  const u = calUrl(tok), g = 'https://calendar.google.com/calendar/r?cid=' + encodeURIComponent(u.replace(/^https?:/, 'webcal:'));
  return '<p class="meta">Your dated tasks and follow-ups show in a calendar called “Waffle”. Google refreshes it every few hours.</p><div class="acts"><a class="btn go sm" href="' + esc(g) + '" target="_blank" rel="noopener">Open in Google Calendar</a><button class="btn sm" data-act="calcopy">Copy link</button><button class="btn ghost sm" data-act="calmake">Make a new link</button></div><p class="meta">Keep the link private. Making a new one stops the old one working.</p>';
}
async function calMake() {
  const { data, error } = await sb.rpc('new_cal_token'); if (error) return showToast('Could not connect: ' + error.message);
  profile = { ...(profile || {}), calendar: data }; renderSheet(); showToast('Calendar link ready. Tap “Open in Google Calendar”.');
}
// Meetings in: the person pastes their calendar's private iCal address once; the server reads it and adds the coming week as dated tasks
let gcalBusy = false, gcalPick = null;
function gcalBox() {
  if (!profile?.gcal) return '<p class="meta">Bring the next 7 days of meetings into your task list, each on its day. New ones keep coming in. This is separate from showing Waffle in Google Calendar below.</p>' +
    '<ol class="gsteps"><li>On a computer, open <a href="https://calendar.google.com/calendar/r/settings" target="_blank" rel="noopener">Google Calendar settings</a>.</li><li>On the left, click your calendar’s name under “Settings for my calendars”.</li><li>Scroll to the bottom. Copy “Secret address in iCal format”.</li><li>Paste it here.</li></ol>' +
    '<form class="fld" data-form="gcal"><div class="setrow"><input name="s" placeholder="https://calendar.google.com/calendar/ical/…/basic.ics" autocomplete="off" data-nomic="1" style="flex:1" aria-label="Secret address in iCal format"><button class="btn go sm" type="submit"' + (gcalBusy ? ' disabled' : '') + '>' + (gcalBusy ? 'Checking…' : 'Link') + '</button></div></form>' +
    '<p class="meta">This link lets anyone who has it read your calendar, so Waffle keeps it on the server and never shows it again. You can reset it in Google settings any time.</p>';
  const when = profile.gcal_synced ? 'Last checked ' + new Date(profile.gcal_synced).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) + '.' : '';
  const pick = gcalPick ? (gcalPick.length ? '<div class="gpick">' + gcalPick.map((e, i) => '<label class="setrow"><input type="checkbox" data-gpi="' + i + '"' + (e.on ? ' checked' : '') + '> <span><b>' + esc(e.title) + '</b> <span class="meta">' + esc(fmt(e.day)) + (e.time ? ', ' + e.time : '') + '</span></span></label>').join('') + '</div><div class="acts"><button class="btn go sm" data-act="gadd">Add ' + gcalPick.filter(e => e.on).length + '</button><button class="btn ghost sm" data-act="gcancel">Not now</button></div>' : '<p class="meta">No new meetings in the next 7 days.</p>') : '';
  return '<p class="meta">Linked. Meetings for the next 7 days come in as tasks on their day. Untouched ones tidy themselves away once they’ve passed. ' + when + '</p>' +
    '<label class="setrow"><input type="checkbox" data-act="gauto" ' + (profile.gcal_auto ? 'checked' : '') + '> Add new meetings on their own</label>' +
    '<div class="acts"><button class="btn sm" data-act="gcheck"' + (gcalBusy ? ' disabled' : '') + '>' + (gcalBusy ? 'Checking…' : profile.gcal_auto ? 'Check now' : 'Choose meetings to add') + '</button><button class="btn ghost sm danger" data-act="gunlink">Unlink</button></div>' + pick;
}
async function gcalSync(manual) {
  if (!profile?.gcal || gcalBusy) return;
  if (!manual) { const last = profile.gcal_synced ? Date.parse(profile.gcal_synced) : 0; if (Date.now() - last < 2 * 3600e3) return; }
  gcalBusy = true; if (openId === '_settings') renderSheet();
  try {
    if (!profile.gcal_auto && manual) { const r = await api('/api/gcal', { action: 'preview' }); gcalPick = r.items.map(e => ({ ...e, on: true })); }
    else { const r = await api('/api/gcal', { action: 'sync' }); if (r.added || manual) showToast(r.added ? r.added + ' meeting' + (r.added > 1 ? 's' : '') + ' added from your calendar' : 'No new meetings'); if (r.added || r.removed) await loadAll(); }
    profile.gcal_synced = new Date().toISOString();
  } catch (e) { if (manual) showToast(e.message); }
  gcalBusy = false; if (openId === '_settings') renderSheet();
}
// One-off move from the first (Claude artifact) tracker: same task shape, new ids, skips samples and repeats
async function importOld(file) {
  let list; try { list = JSON.parse(await file.text()); } catch { return showToast('That file isn’t a tracker export'); }
  if (!Array.isArray(list)) list = list.tasks || [];
  const have = new Set([...tasks.values()].map(t => t.src)); let n = 0;
  for (const o of list) {
    if (!o || o.example || !o.title || have.has('old:' + o.id)) continue;
    const t = newTask({ title: o.title, from: me, to: me, deadline: o.deadline, priority: o.priority, steps: o.steps, notes: o.notes || '', src: 'old:' + o.id }, today(), me);
    t.steps = (o.steps || []).map(normStep); if (!t.steps.length) t.steps = [normStep({ text: o.title })];
    t.done = !!o.done; t.doneAt = o.doneAt || null; t.snoozeUntil = o.snoozeUntil || null; t.created = o.created || now();
    t.log = Array.isArray(o.log) ? o.log.slice(-30).map(l => ({ ts: l.ts, text: l.text, by: me })) : t.log;
    persist(t, true); n++;
  }
  render(); showToast(n ? 'Brought in ' + n + ' task' + (n > 1 ? 's' : '') : 'Nothing new to bring in');
}
document.addEventListener('change', e => { if (e.target.id === 'oldImp' && e.target.files[0]) importOld(e.target.files[0]); });
function renderSettings() {
  const wa = profile?.whatsapp;
  $('#sheet').innerHTML = '<div class="hd"><span class="meta">Settings</span><button class="btn sm ghost" data-act="close">Close</button></div>' +
    '<form class="fld" data-form="name"><span>Your name, as your groups see it</span><div class="setrow"><input name="s" value="' + esc(profile?.name || '') + '" style="flex:1"><button class="btn sm" type="submit">Save</button></div></form>' +
    (!cfg.botNumber ? '' : '<h2>WhatsApp</h2>') + (!cfg.botNumber ? '' : wa ? '<p>Linked to <b>' + esc(wa) + '</b>. Message <a href="https://wa.me/' + esc(cfg.botNumber) + '" target="_blank" rel="noopener">+' + esc(cfg.botNumber) + '</a> things like “renew car insurance by 20th” or “called the agent, waiting for a quote”.</p><label class="setrow"><input type="checkbox" data-act="brief" ' + (profile.brief ? 'checked' : '') + '> Send me a morning brief at 8 AM</label><button class="btn sm ghost danger" data-act="unlink">Unlink WhatsApp</button>' :
      '<p>Send tasks and updates from WhatsApp. Tap below to get a code, then send it to the bot.</p><div id="linkbox"><button class="btn go sm" data-act="linkcode">Link my WhatsApp</button></div>') +
    '<h2>Meetings from Google Calendar' + gpill(profile?.gcal, 'Linked', 'Not linked yet') + '</h2>' + gcalBox() +
    '<h2>Show Waffle in Google Calendar' + gpill(profile?.calendar, 'On', 'Off') + '</h2>' + calBox() +
    '<h2>Bring in your old tracker</h2><p class="meta">Pick the file Claude made from your earlier tracker (old-tracker.json). Each task comes in once.</p><label class="btn sm file">Choose file<input type="file" accept=".json,application/json" id="oldImp" hidden></label>' +
    '<h2>Password</h2><p class="meta">' + (hasPw() ? 'Sign in anywhere with your email and this password. You can change it here.' : 'Set one so you can sign in anywhere with your email and password.') + '</p>' + pwForm(hasPw() ? 'Change password' : 'Set password') +
    '<h2>Tour</h2><p class="meta">A one-minute walk round Waffle with Toffee.</p><div class="acts"><button class="btn sm" data-act="tour">Show me around again</button></div>' +
    '<h2>Install on your phone</h2><p class="meta">iPhone: open this page in Safari, tap Share, then “Add to Home Screen”. Android: open the Chrome menu and tap “Install app”.</p>' +
    '<div class="acts"><button class="btn" data-act="signout">Sign out</button></div>';
}
// The few actions that fit the task's current state, shown at the top of its sheet
// Task sheet top: waffle, title, when + who on one subline (tap to change), whole-task tick at the right
let metaOpen = null;
function taskHead(t, whoSel) {
  const w = whenOf(t), wl = t.done ? 'Finished' + (t.doneAt ? ' ' + fmt(ds(new Date(t.doneAt))) : '') : w === 'today' ? 'Today' : w === 'date' ? (fmt(t.deadline) || 'On a date') : 'Anytime';
  const wl1 = wl.charAt(0).toUpperCase() + wl.slice(1);
  const cs = cur(t), ow = cs && cs.who && !people.has(cs.who) ? cs.who : null;
  const wh = ow ? 'Waiting on ' + esc(ow) : t.from !== t.to ? (t.from === me ? esc(nameOf(t.to)) + ' is doing it' : esc(nameOf(t.from)) + ' asked you') : 'You';
  const open = metaOpen === t.id && !t.done;
  const meta = open ? '<div class="tmeta"><label><span>When</span><select data-f="when">' + WHEN.map(([k, , l]) => '<option value="' + k + '"' + (w === k ? ' selected' : '') + '>' + l + '</option>').join('') + '</select></label>' + (w === 'date' ? '<label><span>Date</span><input type="date" data-f="deadline" value="' + esc(t.deadline || '') + '" min="' + today() + '"></label>' : '') + (whoSel || (t.from === me ? '<p class="tmh">To hand this to someone, invite them to a <a href="#family" data-act="close">group</a> first. For one step, tap ⋯ on it and type any name.</p>' : '')) + '</div>' : '';
  return '<div class="thead">' + waffle(t, 40) + '<div class="thx"><input class="tt" data-f="title" value="' + esc(t.title) + '" aria-label="Task name"><button class="tsub' + (open ? ' on' : '') + '" data-act="tmeta"' + (t.done ? ' disabled' : '') + '>' + esc(wl1) + ' · ' + wh + (t.done ? '' : ' <i>' + (open ? '▴' : '▾') + '</i>') + '</button></div>' +
    '<button class="tfin' + (t.done ? ' on' : '') + '" data-act="' + (t.done ? 'reopen' : 'finish') + '" aria-label="' + (t.done ? 'Reopen task' : 'Mark the whole task done') + '" title="' + (t.done ? 'Reopen' : 'Whole task done') + '"></button></div>' + meta;
}
// One step: tick, text, small chips (date, "after ...", who, follow-up); ⋯ opens its options
let stepOpen = null, addAt = '', addAfter = false;
const stepLabel = s => s.text.length > 26 ? s.text.slice(0, 24) + '…' : s.text;
function stepRow(t, s, i, c) {
  const lock = !s.done && !ready(t, s), dep = s.after && t.steps.find(x => x.id === s.after), open = stepOpen === s.id && !s.done, T = today();
  const chips = [];
  if (s.done) { if (s.doneAt) chips.push('<span>done ' + esc(fmt(ds(new Date(s.doneAt)))) + '</span>'); }
  else {
    if (dep) chips.push('<span class="sdep' + (lock ? ' lk' : '') + '">' + (lock ? LOCKI : '') + 'After “' + esc(stepLabel(dep)) + '”</span>');
    if (s.at) chips.push('<span class="sat' + (s.at > T ? '' : ' now') + '">' + esc(s.at > T ? 'On ' + fmt(s.at) : fmt(s.at)) + '</span>');
    if (s.kind === 'wait') chips.push('<span class="swt">Waiting' + (s.followUp ? ' · follow up ' + esc(fmt(s.followUp)) : '') + '</span>');
    if (s.who) chips.push('<span class="swho">' + avatar(whoOf(t, s), ' sm') + esc(whoLabel(whoOf(t, s))) + '</span>');
  }
  const earlier = t.steps.slice(0, t.steps.indexOf(s)).filter(x => !isAuto(t, x));
  const opts = open ? '<div class="sopt">' +
    schedBtn('at:' + s.id, s.at, 'On') +
    (earlier.length ? '<label>Starts <select data-sf="after"><option value="">Any time</option>' + earlier.map(x => '<option value="' + esc(x.id) + '"' + (s.after === x.id ? ' selected' : '') + '>After “' + esc(stepLabel(x)) + '”</option>').join('') + '</select></label>' : '') +
    '<button class="kind' + (s.kind === 'wait' ? ' wt' : '') + '" data-act="kind">' + (s.kind === 'wait' ? 'Waiting on someone' : 'To do') + '</button>' +
    (s.kind === 'wait' ? schedBtn('fu:' + s.id, s.followUp, 'Follow up') : '') +
    '<label class="whof">' + avatar(whoOf(t, s), ' sm') + '<input data-sf="who" list="whoList" value="' + esc(s.who ? whoLabel(whoOf(t, s)) : '') + '" placeholder="' + esc(whoLabel(t.to)) + '" aria-label="Who is responsible for this step"></label>' +
    '<button class="sdel" data-act="del">Delete step</button></div>' : '';
  return '<div class="srow' + (s === c ? ' cur' : '') + (s.done ? ' dn' : '') + (lock ? ' lk' : '') + (dep ? ' dep' : '') + '" data-sid="' + esc(s.id) + '"><input type="checkbox" data-act="chk" ' + (s.done ? 'checked' : '') + (lock ? ' disabled title="Waiting for “' + esc(stepLabel(dep)) + '”"' : '') + ' aria-label="Done"><div><input class="stx" data-sf="text" value="' + esc(s.text) + '" aria-label="Step ' + (i + 1) + '">' + (chips.length ? '<div class="schips">' + chips.join('') + '</div>' : '') + opts + '</div><div class="sbtn">' + (s.done ? '<button data-act="del" aria-label="Delete step">✕</button>' : '<button data-act="sopen" aria-label="Step options" class="' + (open ? 'on' : '') + '">⋯</button>') + '</div></div>';
}
const LOCKI = '<svg viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="3.5" y="7" width="9" height="6.5" rx="1.5"/><path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2"/></svg>';
// One "Schedule" choice everywhere in the steps: Today / Tomorrow / In 3 days / Next week / a date
let schedOpen = null;
const SCHED = [['Today', 0], ['Tomorrow', 1], ['In 3 days', 3], ['Next week', 7]];
function schedBtn(key, val, label) {
  const open = schedOpen === key;
  return '<button type="button" class="aot sch' + (val ? ' on' : '') + (open ? ' op' : '') + '" data-act="schopen" data-k="' + esc(key) + '">' + CALI + esc(val ? label + ' ' + fmt(val) : label === 'Follow up' ? 'Follow up' : 'Schedule') + '</button>' +
    (open ? '<div class="menu smenu">' + SCHED.map(([l, d]) => '<button type="button" class="btn sm" data-act="sset" data-k="' + esc(key) + '" data-d="' + d + '">' + l + '</button>').join('') + '<label class="btn sm pick">Pick a date<input type="date" data-sk="' + esc(key) + '" min="' + today() + '"></label>' + (val ? '<button type="button" class="btn sm ghost" data-act="sset" data-k="' + esc(key) + '" data-d="x">No date</button>' : '') + '</div>' : '');
}
function schedSet(key, v) {
  schedOpen = null;
  if (key === 'add') { addAt = v || ''; renderSheet(); return setTimeout(() => $('#sheet [name=s]')?.focus(), 0); }
  const [f, sid] = key.split(':');
  sheetEdit(x => { const st = x.steps.find(y => y.id === sid); if (!st) return; if (f === 'fu') st.followUp = v; else { st.at = v; log(x, v ? st.text + ': set for ' + fmt(v) : st.text + ': date cleared'); } }, true);
}
// Add a step: optional date, and "after the last step" so it waits for it
function addStepForm(t) {
  const last = [...t.steps].reverse().find(x => !x.done && !isAuto(t, x));
  return '<form class="addst" data-form="addst"><input name="s" placeholder="＋ Add a step" aria-label="Add a step"><button class="btn" type="submit">Add</button></form><div class="addopt">' + schedBtn('add', addAt, 'On') + (last ? '<button type="button" class="aot' + (addAfter ? ' on' : '') + '" data-act="addafter">' + LOCKI + (addAfter ? 'After “' + esc(stepLabel(last)) + '”' : 'Only after the last step') + '</button>' : '') + '</div>';
}
// Small buttons under the steps: reschedule, and follow-up choices while waiting on someone
function stepActs(t) {
  if (t.done) return '';
  const c = cur(t), b = [];
  if (asked(t)) b.push('<button class="tsm" data-act="poke">Nudge ' + esc(nameOf(t.to)) + '</button>');
  if (c && c.kind === 'wait' && !asked(t)) b.push('<button class="tsm" data-act="nudge">I followed up</button><button class="tsm" data-act="takeover">I’ll take it over</button>');
  if (snoozed(t)) b.push('<button class="tsm" data-act="unsz">Bring back now</button>');
  const T = today(), menu = menuId === t.id ? '<div class="menu"><button class="btn sm" data-act="sz" data-d="1">Tomorrow</button><button class="btn sm" data-act="sz" data-d="3">In 3 days</button><button class="btn sm" data-act="sz" data-d="7">Next week</button><input type="date" data-act="szd" aria-label="Pick a date" min="' + addDays(T, 1) + '"></div>' : '';
  return (b.length ? '<div class="tsms">' + b.join('') + '</div>' : '') + menu;
}
// Top of a task's details: its icon, a progress ring and how long the chain has been going
// When: Today (urgent), On a date, or Anytime. One tap to switch.
// "What's next?" after the last step: big, clearly tappable choices instead of small links
function nextChoices(t) {
  const lastDone = [...t.steps].reverse().find(s => s.done);
  return '<div class="nxq">' + (lastDone ? '🎉 <b>“' + esc(lastDone.text) + '” is done.</b> What happens next?' : '<b>What’s the first step?</b>') + '</div><div class="nxopts">' +
    '<button class="nxo ok" data-act="finish"><span class="nxi">✓</span><span class="nxt"><b>That’s it, task complete</b><small>Move “' + esc(t.title) + '” to Done</small></span><span class="nxc">›</span></button>' +
    '<form class="nxo add" data-form="next"><span class="nxi">＋</span><input name="s" placeholder="Type the next step…" aria-label="Next step" autocomplete="off"><button class="addbtn" type="submit">Add</button></form>' +
    '<button class="nxo" data-act="nwait" data-d="3"><span class="nxi"></span><span class="nxt"><b>Waiting on someone</b><small>I’ll remind you to follow up in 3 days</small></span><span class="nxc">›</span></button>' +
    '<button class="nxo" data-act="sz" data-d="1"><span class="nxi">🌙</span><span class="nxt"><b>Decide tomorrow</b><small>Ask me again tomorrow</small></span><span class="nxc">›</span></button></div>';
}
function renderNextSheet() {
  const t = tasks.get(openId.slice(2)); if (!t || cur(t) || t.done) { closeSheet(); return; }
  $('#sheet').innerHTML = '<div class="hd"><span class="meta">Step done</span><button class="btn sm ghost" data-act="close">Close</button></div><div class="nxsheet" data-id="' + esc(t.id) + '"><div class="nxhead">' + catIcon(t, ' md') + '<div><div class="meta">' + esc(t.title) + '</div>' + chainBar(t) + '</div></div>' + nextChoices(t) + '</div>';
}
// Category in the task sheet: the person's own list, one tap to pick, "+ New" to make one
function areaPicker(t) {
  return '<div class="fld"><span>Category</span><div class="areap">' + areasT().map(a => '<button data-act="area" data-a="' + esc(a[0]) + '" style="--h:' + a[1] + '" class="' + (t.area === a[0] ? 'on' : '') + '">' + areaIcon(a) + esc(a[0]) + '</button>').join('') + (newAreaAt === 'sheet' ? '<input class="newarea" id="snewarea" placeholder="Name, then Enter" maxlength="24" aria-label="New category name">' : '<button class="anew" data-act="newarea" data-at="sheet">＋ New</button>') + '</div></div>';
}
let newAreaAt = null;
const areaIcon = a => '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">' + a[3] + '</svg>';
let menuArea = null;
// Menu: filter your open tasks by category. Categories are yours; manage them from here.
function renderMenu() {
  const act = active(), A = areasT(), by = new Map([...A, NOCAT].map(a => [a[0], []]));
  for (const t of act) by.get(catOf(t)[0]).push(t);
  if (menuArea && !by.has(menuArea)) menuArea = null;
  const chip = (k, label, n, h, icon) => '<button class="fchip' + ((menuArea || '') === k ? ' on' : '') + '" data-act="marea" data-a="' + esc(k) + '"' + (h != null ? ' style="--h:' + h + '"' : '') + '>' + (icon || '') + esc(label) + '<b>' + n + '</b></button>';
  const chips = '<div class="fchips">' + chip('', 'All', act.length) + A.map(a => chip(a[0], a[0], by.get(a[0]).length, a[1], areaIcon(a))).join('') + (by.get(NOCAT[0]).length && A.length ? chip(NOCAT[0], 'No category', by.get(NOCAT[0]).length, null) : '') + '<button class="fchip edit" data-act="areas">' + (A.length ? 'Edit' : '＋ Make categories') + '</button></div>';
  const intro = A.length ? '' : '<div class="mintro"><b>Sort tasks your way.</b><span>Make a few categories, then pick one when you add a task. It’s optional.</span><div class="msug">' + ['Health', 'Money', 'Home', 'Family', 'Work', 'Travel'].map(n => '<button data-act="sugarea" data-a="' + n + '">＋ ' + n + '</button>').join('') + '</div></div>';
  const list = (menuArea ? by.get(menuArea) : act).sort((x, y) => score(y) - score(x));
  const groups = !menuArea && A.length ? [...A, NOCAT].filter(a => by.get(a[0]).length).map(a => '<h2 class="mh" style="--h:' + a[1] + '"><span class="mdot"></span>' + esc(a[0]) + ' <small>' + by.get(a[0]).length + '</small></h2><div class="list card">' + by.get(a[0]).sort((x, y) => score(y) - score(x)).map(row).join('') + '</div>').join('') : (list.length ? '<div class="list card">' + list.map(row).join('') + '</div>' : empty('Nothing here', 'Open a task and pick this category, or choose it when you add one.'));
  return chips + intro + groups;
}
// Manage categories: rename, recolour, delete, add
function renderAreasSheet() {
  const cnt = n => [...tasks.values()].filter(t => t.area === n && !t.done).length;
  $('#sheet').innerHTML = '<div class="hd"><span class="meta">Categories</span><button class="btn sm ghost" data-act="close">Close</button></div><p class="meta">Yours to name. Tap a colour dot to change it. Deleting one leaves its tasks with no category.</p><div class="alist">' + myAreas.map((a, i) => { const T = areaTuple(a); return '<div class="arow" data-ai="' + i + '" style="--h:' + a.h + '"><button class="adot" data-act="acol" aria-label="Change colour">' + areaIcon(T) + '</button><input data-af="n" value="' + esc(a.n) + '" maxlength="24" aria-label="Category name"><span class="meta">' + cnt(a.n) + ' open</span><button class="adel" data-act="adel" aria-label="Delete ' + esc(a.n) + '">✕</button></div>'; }).join('') + '</div><form class="addst" data-form="area"><input name="s" placeholder="New category, e.g. Work" maxlength="24" aria-label="New category"><button class="btn" type="submit">Add</button></form>';
}
function whenPicker(t) {
  const w = whenOf(t);
  return '<div class="fld"><span>When</span><div class="whenp">' + WHEN.map(([k, e, l]) => '<button data-act="when" data-w="' + k + '" class="' + (w === k ? 'on' : '') + '"><i>' + e + '</i>' + l + '</button>').join('') + '</div>' + (w === 'date' ? '<input type="date" class="wdate" data-f="deadline" value="' + esc(t.deadline || '') + '" min="' + today() + '" aria-label="Date">' : '') + '<p class="meta whelp">' + (w === 'today' ? 'Stays on Today until it’s done.' : w === 'date' ? 'Moves to Today ' + (t.deadline && diff(t.deadline, today()) <= 1 ? esc(fmt(t.deadline)) : 'on ' + esc(fmt(t.deadline) || 'that day')) + '.' : 'Lives in your Anytime list, off Today, until you pull it in.') + '</p></div>';
}
function setWhen(t, w) {
  act(t, '', x => { if (w === 'today') { x.priority = 2; x.snoozeUntil = null; } else if (w === 'date') { x.priority = x.priority === 2 ? 0 : x.priority; if (!x.deadline) x.deadline = addDays(today(), 1); } else { x.priority = x.priority === 2 ? 0 : x.priority; x.deadline = null; } log(x, w === 'today' ? 'Set for today' : w === 'date' ? 'Set for ' + fmt(x.deadline) : 'Moved to Anytime'); });
  showToast(w === 'today' ? 'On Today: ' + t.title : w === 'date' ? t.title + ': ' + fmt(t.deadline) : 'Moved to Anytime', true);
  if (openId === t.id) { renderSheet(); if (w === 'date') setTimeout(() => $('#sheet .wdate')?.showPicker?.(), 50); }
}
function hero(t) {
  const n = t.steps.length, nd = t.steps.filter(s => s.done).length, age = daysSince(t.created || now()), last = [...t.steps].filter(s => s.doneAt).sort((a, b) => b.doneAt - a.doneAt)[0];
  const ago = d => d < 1 ? 'today' : d === 1 ? 'yesterday' : d + ' days ago';
  return '<div class="hero" style="--h:' + catOf(t)[1] + '">' + waffle(t, 64, ' big') + '<div class="hst"><b>' + nd + ' of ' + n + ' squares</b><span>' + (t.area ? esc(catOf(t)[0]) + ' · ' : '') + 'started ' + ago(age) + (last ? ' · last step ' + ago(daysSince(last.doneAt)) : '') + '</span></div></div>';
}
// WhatsApp reminders: on the day before / the morning, Waffle hands you the message ready to send (opens WhatsApp)
function waDue(t, T = today()) {
  const r = t.remind; if (!r?.phone || !t.deadline || t.done) return null;
  const k = r.before && t.deadline === addDays(T, 1) ? 'before' : r.morning && t.deadline === T ? 'morning' : null;
  return k && !(r.waSent || []).includes(t.deadline + ':' + k) ? k : null;
}
function waText(t, k) {
  const r = t.remind, tm = r.time ? (([h, m]) => ' at ' + ((h % 12) || 12) + (m ? ':' + String(m).padStart(2, '0') : '') + (h < 12 ? ' am' : ' pm'))(r.time.split(':').map(Number)) : '';
  return 'Hi' + (r.name ? ' ' + r.name.split(' ')[0] : '') + ', a reminder: ' + t.title + ' is ' + (k === 'before' ? 'tomorrow' : 'today') + tm + '.' + (r.note ? ' ' + r.note : '');
}
function waSend(t) {
  const k = waDue(t) || (t.deadline === today() ? 'morning' : 'before');
  window.open('https://wa.me/' + t.remind.phone + '?text=' + encodeURIComponent(waText(t, k)), '_blank', 'noopener');
  act(t, '', x => { x.remind = { ...x.remind, waSent: [...(x.remind.waSent || []), x.deadline + ':' + k].slice(-10) }; log(x, 'Reminded ' + (x.remind.name || 'them') + ' on WhatsApp'); });
}

// Remind someone else about this task (by email): a calendar invite now, then the day before and/or the morning of
let remindForm = null;
function remindBox(t) {
  const r = t.remind, PPL = '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M8 2.2a3.6 3.6 0 0 0-3.6 3.6c0 3-1.4 4.2-1.4 4.2h10s-1.4-1.2-1.4-4.2A3.6 3.6 0 0 0 8 2.2zM6.6 12.6a1.5 1.5 0 0 0 2.8 0"/></svg>';
  if (remindForm?.id === t.id) {
    const f = remindForm, pc = f.name && contactOf(f.name); if (pc) { f.email = f.email || pc.email || ''; f.phone = f.phone || (pc.phone ? '+' + pc.phone : ''); }
    const mem = f.name && [...people.keys()].find(i => i !== me && (people.get(i) || '').toLowerCase() === f.name.trim().toLowerCase());
    return '<div class="rmd open"><h2>' + PPL + ' Remind someone</h2><form class="rmdf" data-form="remind">' +
      '<label><span>Who</span><input name="name" list="rmdList" value="' + esc(f.name || '') + '" placeholder="e.g. Shreyas" autocomplete="off" required><datalist id="rmdList">' + [...others().map(nameOf), ...contacts.map(c => c.name)].map(n => '<option value="' + esc(n) + '">').join('') + '</datalist></label>' +
      (mem ? '<p class="meta rmdm">' + esc(nameOf(mem)) + ' is in your groups, so it goes to the email they sign in to Waffle with.</p>' : '<label><span>Their email</span><input name="email" type="email" value="' + esc(f.email || '') + '" placeholder="name@gmail.com" data-nomic="1" autocomplete="off"></label>') +
      (t.deadline ? '' : '<label><span>Date</span><input name="date" type="date" min="' + today() + '" required></label>') +
      '<label><span>Their WhatsApp number <small>optional</small></span><input name="phone" type="tel" value="' + esc(f.phone || '') + '" placeholder="+91 98xxx xxxxx" data-nomic="1" autocomplete="off"></label>' +
      '<label><span>Time <small>optional</small></span><input name="time" type="time" value="' + esc(f.time || '') + '"></label>' +
      '<div class="rmdc"><label><input type="checkbox" name="invite"' + (f.invite !== false ? ' checked' : '') + '> Send a calendar invite now</label><label><input type="checkbox" name="before"' + (f.before !== false ? ' checked' : '') + '> Remind them the day before</label><label><input type="checkbox" name="morning"' + (f.morning !== false ? ' checked' : '') + '> And on the morning</label></div><p class="meta">Emails go by themselves at 8 am. With a WhatsApp number, Toffee also hands you the message ready to send on those days.</p>' +
      '<label><span>Note <small>optional</small></span><input name="note" value="' + esc(f.note || '') + '" placeholder="e.g. Carry the X-ray"></label>' +
      '<div class="acts"><button class="btn go" type="submit">' + (f.busy ? 'Saving…' : 'Save reminder') + '</button><button class="btn ghost" type="button" data-act="rmdcancel">Cancel</button></div></form>' +
      (cfg.mail ? '' : '<p class="meta">Emails go out once email is switched on in Settings. Everything else is saved now.</p>') + '</div>';
  }
  if (!r) return '<button class="rmdbtn" data-act="rmdopen">' + PPL + '<span><b>Remind someone about this</b><small>Sends them a calendar invite and a reminder email</small></span><i>›</i></button>';
  const when = [r.before && 'the day before', r.morning && 'on the morning'].filter(Boolean).join(' and ');
  return '<div class="rmd"><h2>' + PPL + ' Reminding ' + esc(r.name || r.email) + '</h2><p class="meta">' + (r.invited ? 'Invite sent ' + esc(fmt(ds(new Date(r.invited)))) + '. ' : '') + (when ? 'Email reminder ' + when + (r.time ? ' (' + esc(r.time) + ')' : '') + '.' : 'No reminder emails.') + '</p><div class="links"><button class="pill" data-act="rmdedit">Change</button><button class="pill" data-act="rmdstop">Stop reminding</button></div></div>';
}
async function remindSave(t, fd) {
  const name = String(fd.get('name') || '').trim(), mem = [...people.keys()].find(i => i !== me && (people.get(i) || '').toLowerCase() === name.toLowerCase());
  const date = fd.get('date'); if (!t.deadline && okDate(date)) { act(t, '', x => { x.deadline = date; log(x, 'Date set to ' + date); }); await new Promise(r => setTimeout(r, 900)); }
  const phone = String(fd.get('phone') || '').replace(/[^\d+]/g, ''), wa = phone ? (phone.startsWith('+') ? phone.slice(1) : phone.length === 10 ? '91' + phone : phone).replace(/\D/g, '') : '';
  const rm = { name: mem ? nameOf(mem) : name, email: mem ? null : String(fd.get('email') || '').trim(), phone: wa || null, member: mem || null, time: fd.get('time') || null, before: !!fd.get('before'), morning: !!fd.get('morning'), note: String(fd.get('note') || '').trim() };
  if (!rm.member && !rm.phone && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rm.email)) return showToast('Add their email or WhatsApp number');
  remindForm = { ...remindForm, ...rm, invite: !!fd.get('invite'), busy: true }; renderSheet();
  if (!rm.member && rm.name) { const pc = contactOf(rm.name); if (!pc || (rm.phone && !pc.phone) || (rm.email && !pc.email)) saveContact({ id: pc?.id, name: pc?.name || rm.name, phone: rm.phone || pc?.phone, email: rm.email || pc?.email }); }
  try {
    const r = await api('/api/remind', { id: t.id, remind: rm, invite: !!fd.get('invite') });
    t.remind = { ...rm, invited: r.emailed ? new Date().toISOString() : t.remind?.invited || null }; remindForm = null; renderSheet();
    showToast(r.warn || (r.emailed ? 'Invite sent to ' + rm.name + '. Reminders are set.' : 'Reminders set for ' + rm.name + '.'));
  } catch (e) { remindForm.busy = false; renderSheet(); showToast(e.message); }
}

function renderSheet() {
  if (openId === '_import') return renderImport();
  if (openId === '_settings') return renderSettings();
  if (openId.startsWith('_p:')) return renderPersonSheet();
  if (openId === '_more') return renderMoreSheet();
  if (openId === '_areas') return renderAreasSheet();
  if (openId.startsWith('_cast')) return castSheet(openId.slice(5));
  if (openId.startsWith('_h')) return renderHabitSheet();
  if (openId.startsWith('_n')) return renderNextSheet();
  const t = tasks.get(openId); if (!t) { closeSheet(); return; }
  const op = others(), c = cur(t), canEdit = t.from === me;
  const cw = c && c.who && !people.has(c.who) ? c.who : null;
  const whoSel = ((op.length || contacts.length) && !t.done && canEdit) ? '<label><span>Who</span><select data-f="to">' + [me, ...op].map(i => '<option value="' + esc(i) + '"' + (t.to === i && !cw ? ' selected' : '') + '>' + esc(i === me ? 'Me' : nameOf(i)) + '</option>').join('') + (contacts.length ? '<optgroup label="People">' + contacts.map(p => '<option value="n:' + esc(p.name) + '"' + (cw && lc(cw) === lc(p.name) ? ' selected' : '') + '>' + esc(p.name) + '</option>').join('') + '</optgroup>' : '') + '</select></label>' : '';
  $('#sheet').innerHTML = '<div class="hd"><span class="meta">' + (t.done ? 'Finished' : 'Task') + '</span><button class="btn sm ghost" data-act="close" aria-label="Close">Close</button></div>' + taskHead(t, whoSel) +
    '<h2>Steps <small>' + (subSteps(t).filter(x => !x.done).length > 1 ? subSteps(t).filter(x => !x.done).length + ' to go' : subSteps(t).length ? 'add as many as you like' : 'break it down if it helps') + '</small></h2><datalist id="whoList">' + [...new Set([...[me, ...others()].map(i => i === me ? 'Me' : nameOf(i)), ...contacts.map(c => c.name)])].map(n => '<option value="' + esc(n) + '">').join('') + '</datalist><div class="steps">' + t.steps.filter(s => s.done || !isAuto(t, s)).map((s, i) => stepRow(t, s, i, c)).join('') + '</div>' + (t.done ? '' : addStepForm(t)) + stepActs(t) +
    '<h2 class="moreh">More options</h2>' + areaPicker(t) + (canEdit && !t.done ? remindBox(t) : '') +
    '<label class="fld"><span>Notes, contacts, policy numbers</span><textarea data-f="notes">' + esc(t.notes) + '</textarea></label>' + (canEdit ? '<div class="acts"><button class="btn ghost danger" data-act="delete">' + (delArm ? 'Tap again to delete' : 'Delete task') + '</button></div>' : '') +
    (t.log.length ? '<h2>History</h2><ul class="log">' + t.log.slice(-8).reverse().map(l => '<li>' + esc(new Date(l.ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })) + ' · ' + (l.by && l.by !== me ? esc(nameOf(l.by)) + ': ' : '') + esc(l.text) + '</li>').join('') + '</ul>' : '');
}
function sheetEdit(fn, rerender) { const t = tasks.get(openId); if (!t) return; fn(t); persist(t, true); if (rerender) renderSheet(); }

/* ---------- events ---------- */
document.addEventListener('click', async e => {
  const b = e.target.closest('[data-act]'); if (!b || b.disabled) return; const a = b.dataset.act; if (a === 'szd' || a === 'brief') return;
  const host = b.closest('[data-id]'); const t = host ? tasks.get(host.dataset.id) : (openId && b.closest('#sheet') ? tasks.get(openId) : null); const sid = b.closest('[data-sid]')?.dataset.sid;
  if (openId?.startsWith('_n') && ['nwait', 'sz'].includes(a)) setTimeout(closeSheet, 0);
  if (a.startsWith('cine')) { if (a === 'cinech') { document.querySelector('.serve')?.remove(); if (openId?.startsWith('_cast')) closeSheet(); return playChapter(+b.dataset.i); } return cine && cineAct(a, b); }
  if (a === 'qarea' || a === 'newarea' && b.dataset.at === 'q') { if (a === 'qarea') { qArea = qArea === b.dataset.a ? null : b.dataset.a; renderParse(); $('#qin').focus(); } else { newAreaAt = 'q'; renderParse(); setTimeout(() => $('#qnewarea')?.focus(), 20); } return; }
  if (a === 'qfu') { qWho = $('#qwho')?.value ?? qWho; qFu = addDays(today(), +b.dataset.n); renderParse(); return; }
  if (a === 'qwhom') { qWho = $('#qwho')?.value ?? qWho; qOther = b.dataset.o === '1'; renderParse(); if (qOther) setTimeout(() => $('#qwho')?.focus(), 0); else $('#qin').focus(); return; }
  if (a === 'qw') { qWhen = b.dataset.w; if (qWhen !== 'date') qDate = null; renderParse(); if (qWhen === 'date' && $('#qdate')) { $('#qdate').focus(); try { $('#qdate').showPicker(); } catch {} } else $('#qin').focus(); return; }
  if (a.startsWith('b-')) return buddyAct(a, b);
  if (a.startsWith('h-')) { if (b.closest('#bub')) buddyAnswered(b); return habitAct(a, b); }
  if (b.closest('#bub')) buddyAnswered(b);
  if (a === 'done') { const r = b.getBoundingClientRect(), tt = tasks.get(b.closest('[data-id]')?.dataset.id); burst(r.left + r.width / 2, r.top + r.height / 2, 10, topIcon(tt ? toppingFor(tt) : 'honey')); setTimeout(chomp, 250); const bd = $('#buddy'); if (bd) { bd.classList.remove('cheer'); void bd.offsetWidth; bd.classList.add('cheer'); } }
  switch (a) {
    case 'done': return completeStep(t, cur(t)?.kind === 'wait' ? 'Reply received' : 'Done');
    case 'nudge': return nudge(t);
    case 'rmdwa': return waSend(t);
    case 'rmdopen': remindForm = { id: t.id }; return renderSheet();
    case 'rmdedit': remindForm = { id: t.id, ...t.remind }; return renderSheet();
    case 'rmdcancel': remindForm = null; return renderSheet();
    case 'rmdstop': try { await api('/api/remind', { id: t.id, remind: null }); t.remind = null; renderSheet(); showToast('No more reminders for this one'); } catch (e) { showToast(e.message); } return;
    case 'takeover': return act(t, 'It’s yours now: ' + t.title, x => { const c = cur(x); if (!c) return; const from = c.who; c.kind = 'do'; c.who = null; c.followUp = null; x.priority = 2; log(x, 'Took this over' + (from ? ' from ' + whoLabel(from) : '')); });
    case 'poke': return poke(t);
    case 'imtext': return importText($('#imtxt').value, 'the pasted text');
    case 'imadd': return importAdd();
    case 'menu': menuId = menuId === t.id ? null : t.id; return render();
    case 'sz': return snoozeTo(t, addDays(today(), +b.dataset.d));
    case 'unsz': return act(t, 'Back on your list', x => { x.snoozeUntil = null; });
    case 'open': openSheet(t.id); if (b.dataset.focus) setTimeout(() => $('#sheet .addst input')?.focus(), 50); return;
    case 'nwait': { const inp = host.querySelector('[name=s]'), txt = inp && inp.value.trim() || 'Wait for a reply'; addNext(t, txt, 'wait'); const s = cur(t); if (s) { s.followUp = addDays(today(), +b.dataset.d || 3); persist(t); } return; }
    case 'trail': expanded.has(t.id) ? expanded.delete(t.id) : expanded.add(t.id); return render();
    case 'finish': finish(t); if (openId) closeSheet(); return;
    case 'reopen': act(t, 'Reopened ' + t.title, x => { x.done = false; x.doneAt = null; if (!cur(x)) { const l = x.steps[x.steps.length - 1]; if (l) l.done = false; } log(x, 'Reopened'); }); if (openId) renderSheet(); return;
    case 'close': return closeSheet();
    case 'plan': return planDay();
    case 'import': return openImport();
    case 'more': showMore = !showMore; return render();
    case 'wins': showWins = !showWins; return render();
    case 'go-today': location.hash = 'today'; return;
    case 'tryTop': return tryTop(b.dataset.k);
    case 'castopen': return openSheet('_cast' + b.dataset.k);
    case 'castlock': { const c = CAST.find(x => x.k === b.dataset.k); return showToast('Someone new arrives in chapter ' + c.ch + ', at ' + c.at + ' waffles served.'); }
    case 'lockTop': { const x = TOPS.find(y => y[0] === b.dataset.k); return showToast(x[1] + ' unlocks at ' + x[2] + ' waffles served. ' + (x[2] - served().length) + ' to go.'); }
    case 'svx': document.querySelector('.serve')?.remove(); return;
    case 'brunchx': try { localStorage.setItem('waffle.brunch', weekStart(today())); } catch {} return render();
    case 'hint': try { localStorage.setItem('chains.hint', '1'); } catch {} return render();
    case 'later': menuId = menuId === t.id ? null : t.id; return renderSheet();
    case 'pr': return sheetEdit(x => { x.priority = +b.dataset.v; }, true);
    case 'when': reschId = null; return setWhen(t, b.dataset.w);
    case 'resch': reschId = reschId === t.id ? null : t.id; return render();
    case 'rsd': try { b.showPicker?.(); } catch {} return;
    case 'area': return sheetEdit(x => { x.area = x.area === b.dataset.a ? null : b.dataset.a; }, true);
    case 'marea': menuArea = b.dataset.a || null; render(); return;
    case 'areas': return openSheet('_areas');
    case 'sugarea': addArea(b.dataset.a); return render();
    case 'newarea': newAreaAt = b.dataset.at; if (newAreaAt === 'sheet') renderSheet(); else renderParse(); setTimeout(() => $(newAreaAt === 'sheet' ? '#snewarea' : '#qnewarea')?.focus(), 20); return;
    case 'qarea': qArea = qArea === b.dataset.a ? null : b.dataset.a; renderParse(); $('#qin').focus(); return;
    case 'acol': { const i = +b.closest('[data-ai]').dataset.ai, a = myAreas[i]; a.h = AREA_HUES[(AREA_HUES.indexOf(a.h) + 1) % AREA_HUES.length]; saveAreas(); renderSheet(); render(); return; }
    case 'adel': { const i = +b.closest('[data-ai]').dataset.ai, n = myAreas[i].n; myAreas.splice(i, 1); saveAreas(); for (const x of tasks.values()) if (x.area === n) { x.area = null; persist(x, true); } if (menuArea === n) menuArea = null; renderSheet(); render(); showToast('Deleted ' + n); return; }
    case 'nxopen': return openSheet('_n' + t.id);
    case 'calmake': return calMake();
    case 'tour': closeSheet(); return tourStart();
    case 'person': return openSheet('_p:' + b.dataset.n);
    case 'popen': return openSheet(b.dataset.tid);
    case 'pwa': return personWa(b.dataset.n);
    case 'pdel': { if (!delArm) { delArm = true; return renderSheet(); } const c = contactOf(b.dataset.n); if (c) { const { error } = await sb.from('contacts').delete().eq('id', c.id); if (error) return showToast(error.message); contacts = contacts.filter(x => x.id !== c.id); } closeSheet(); render(); return showToast('Removed ' + b.dataset.n + ' from People. Their steps stay.'); }
    case 'mtab': return openSheet('_more');
    case 'schopen': schedOpen = schedOpen === b.dataset.k ? null : b.dataset.k; return renderSheet();
    case 'sset': return schedSet(b.dataset.k, b.dataset.d === 'x' ? null : addDays(today(), +b.dataset.d));
    case 'sopen': stepOpen = stepOpen === sid ? null : sid; return renderSheet();
    case 'addafter': addAfter = !addAfter; renderSheet(); return setTimeout(() => $('#sheet [name=s]')?.focus(), 0);
    case 'tmeta': metaOpen = metaOpen === t?.id ? null : t?.id; return renderSheet();
    case 'msettings': await loadProfile(); return openSheet('_settings');
    case 'pwlater': try { localStorage.setItem('waffle.pwnudge', '1'); } catch {} return render();
    case 'gcheck': return gcalSync(true);
    case 'gcancel': gcalPick = null; return renderSheet();
    case 'gadd': { const keys = gcalPick.filter(e => e.on).map(e => e.key); gcalBusy = true; renderSheet(); try { const r = await api('/api/gcal', { action: 'add', keys }); showToast(r.added + ' added'); await loadAll(); } catch (e) { showToast(e.message); } gcalBusy = false; gcalPick = null; return renderSheet(); }
    case 'gunlink': try { await api('/api/gcal', { action: 'unlink' }); profile.gcal = false; gcalPick = null; showToast('Calendar unlinked. Meetings already added stay.'); } catch (e) { showToast(e.message); } return renderSheet();
    case 'calcopy': navigator.clipboard?.writeText(calUrl(profile.calendar)).then(() => showToast('Link copied')); return;
    case 'chk': return sheetEdit(x => { const s = x.steps.find(s => s.id === sid); const was = cur(x); s.done = b.checked; s.doneAt = b.checked ? now() : null; log(x, (b.checked ? 'Done: ' : 'Undone: ') + s.text); const c = cur(x); if (c && c !== was) enter(c); }, true);
    case 'kind': return sheetEdit(x => { const s = x.steps.find(s => s.id === sid); s.kind = s.kind === 'wait' ? 'do' : 'wait'; if (s.kind === 'wait' && s === cur(x)) enter(s); }, true);
    case 'up': case 'dn': return sheetEdit(x => { const i = x.steps.findIndex(s => s.id === sid), j = a === 'up' ? i - 1 : i + 1; if (j < 0 || j >= x.steps.length) return; [x.steps[i], x.steps[j]] = [x.steps[j], x.steps[i]]; enter(cur(x)); }, true);
    case 'del': return sheetEdit(x => { snap(x, 'Step deleted'); x.steps = x.steps.filter(s => s.id !== sid); enter(cur(x)); }, true);
    case 'delete': if (!delArm) { delArm = true; return renderSheet(); } snap(t, 'Deleted ' + t.title); drop(t.id); openId = null; $('#scrim').hidden = true; return;
    case 'gedit': grpEdit = grpEdit === b.dataset.fid ? null : b.dataset.fid; return render();
    case 'gleave': { const f = families.find(x => x.id === b.dataset.fid); if (!f) return; if (b.dataset.arm !== '1') { b.dataset.arm = '1'; b.textContent = 'Tap again to leave'; return; } const { error } = await sb.rpc('leave_family', { f: f.id }); if (error) return showToast(error.message); grpEdit = null; await loadFamilies(); render(); showToast('You left ' + f.name); return; }
    case 'share': { const f = families.find(x => x.id === b.dataset.fid); const url = inviteUrl(f); const text = 'Join my group “' + f.name + '” on Waffle, so we can share tasks: ' + url; if (navigator.share) { try { await navigator.share({ text }); } catch {} } else { window.open('https://wa.me/?text=' + encodeURIComponent(text), '_blank'); } return; }
    case 'linkcode': { const { data, error } = await sb.rpc('new_link_code'); if (error) return showToast('Could not make a code: ' + error.message); const msg = 'LINK ' + data; $('#linkbox').innerHTML = '<p>Send this message to the bot within 30 minutes:</p><div class="codebox">' + esc(msg) + '</div><p><a class="btn go sm" href="https://wa.me/' + esc(cfg.botNumber) + '?text=' + encodeURIComponent(msg) + '" target="_blank" rel="noopener">Open WhatsApp</a></p><p class="meta">Once it replies, close and reopen settings to see it linked.</p>'; return; }
    case 'unlink': await sb.rpc('unlink_whatsapp'); await loadProfile(); return renderSettings();
    case 'signout': await sb.auth.signOut(); location.href = '/'; return;
  }
});
document.addEventListener('change', async e => {
  const el = e.target;
  if (el.dataset.imi != null) { imp.items[+el.dataset.imi].on = el.checked; return renderImport(); }
  if (el.id === 'imfile' && el.files.length) { const f = el.files[0]; return importText(await f.text(), f.name); }
  if (el.name === 'name' && el.closest('.rmdf') && remindForm) { const isM = n => !!(n && [...people.keys()].find(i => i !== me && (people.get(i) || '').toLowerCase() === n.trim().toLowerCase())); const was = isM(remindForm.name) || !!contactOf(remindForm.name); remindForm.name = el.value; if (was !== (isM(el.value) || !!contactOf(el.value))) { const fd = new FormData(el.form); Object.assign(remindForm, { email: fd.get('email') ?? remindForm.email, phone: fd.get('phone') ?? remindForm.phone, time: fd.get('time'), note: fd.get('note') }); renderSheet(); } return; }
  if (el.dataset.act === 'gauto') { profile.gcal_auto = el.checked; gcalPick = null; api('/api/gcal', { action: 'auto', on: el.checked }).catch(e => showToast(e.message)); return renderSheet(); }
  if (el.dataset.gpi != null) { gcalPick[+el.dataset.gpi].on = el.checked; return renderSheet(); }
  if (el.dataset.act === 'brief') { await sb.from('profiles').update({ brief: el.checked }).eq('id', me); profile.brief = el.checked; return; }
  if (el.dataset.act === 'rsd' && el.value && okDate(el.value)) { const t = tasks.get(el.closest('[data-id]')?.dataset.id); if (!t) return; reschId = null; act(t, '', x => { x.deadline = el.value; if (x.priority === 2) x.priority = 0; x.snoozeUntil = null; log(x, 'Rescheduled to ' + el.value); }); showToast(t.title + ': ' + fmt(el.value), true); return; }
  if (el.dataset.act === 'szd' && el.value) { const t = tasks.get(el.closest('[data-id]')?.dataset.id || openId); return snoozeTo(t, el.value); }
  if (el.dataset.af) { const i = +el.closest('[data-ai]').dataset.ai, old = myAreas[i].n, n = el.value.trim().slice(0, 24); if (!n || n === old) return; myAreas[i].n = n; saveAreas(); for (const x of tasks.values()) if (x.area === old) { x.area = n; persist(x, true); } if (menuArea === old) menuArea = n; render(); return; }
  if (!openId || openId[0] === '_') return;
  if (el.dataset.sk) { if (okDate(el.value)) schedSet(el.dataset.sk, el.value); return; }
  if (el.id === 'addAt') { addAt = okDate(el.value) ? el.value : ''; renderSheet(); setTimeout(() => $('#sheet [name=s]')?.focus(), 0); return; }
  if (el.dataset.f === 'when') { const t = tasks.get(openId); if (t) setWhen(t, el.value); return; }
  if (el.dataset.f === 'to' && el.value.startsWith('n:')) { const n = el.value.slice(2); sheetEdit(x => { const st = cur(x); if (!st) return; st.who = n; st.kind = 'wait'; st.followUp = st.followUp || addDays(today(), 3); enter(st); log(x, n + ' is doing this'); }, true); render(); return; }
  if (el.dataset.f === 'to') { { const x0 = tasks.get(openId), st0 = x0 && cur(x0); if (st0 && st0.who && !people.has(st0.who)) { st0.who = null; st0.kind = 'do'; } } sheetEdit(x => { x.to = el.value; log(x, el.value === me ? 'Took this back' : 'Asked ' + nameOf(el.value) + ' to do this'); }); render(); return; }
  if (el.dataset.f) { const f = el.dataset.f; sheetEdit(x => { if (f === 'deadline') { x.deadline = okDate(el.value) ? el.value : null; setTimeout(renderSheet, 0); } else if (f === 'title') { const nt = el.value.trim() || x.title; x.steps.forEach(st => { if (isAuto(x, st)) st.text = nt; }); x.title = nt; } else x[f] = el.value; }); }
  else if (el.dataset.sf) { const sid = el.closest('[data-sid]').dataset.sid, f = el.dataset.sf; sheetEdit(x => { const s = x.steps.find(s => s.id === sid); if (f === 'followUp') s.followUp = okDate(el.value) ? el.value : null; else if (f === 'at') { s.at = okDate(el.value) ? el.value : null; log(x, s.at ? s.text + ': set for ' + fmt(s.at) : s.text + ': date cleared'); } else if (f === 'after') { s.after = el.value || null; log(x, s.after ? s.text + ': waits for another step' : s.text + ': can start any time'); } else if (f === 'who') { const v = el.value.trim(), m = [...people.keys()].find(i => i === me ? /^(me|you)$/i.test(v) || v.toLowerCase() === (people.get(me) || '').toLowerCase() : (people.get(i) || '').toLowerCase() === v.toLowerCase()); const nw = !v ? null : m || v; if (nw !== s.who) { s.who = nw; log(x, nw ? whoLabel(nw) + ' is responsible for: ' + s.text : 'Cleared who is responsible for: ' + s.text); } } else s.text = el.value.trim() || s.text; }); if (f === 'who' || f === 'at' || f === 'after') renderSheet(); }
});
document.addEventListener('submit', async e => {
  const f = e.target; e.preventDefault();
  if (f.id === 'qa') {
    const v = $('#qin').value.trim(); if (!v) return; const p = parseQuick(v, today()); let to = $('#qfor').value || me;
    const q = quickWhen(p, v), pr = q.w === 'today' ? 2 : p.priority === 2 ? 0 : p.priority, dl = q.w === 'date' ? q.date || addDays(today(), 1) : q.w === 'today' ? p.deadline : null;
    let title = p.title, area = qArea;
    if (q.other) { const ww = waitWho(title); if (ww && ww.rest) title = ww.rest[0].toUpperCase() + ww.rest.slice(1); } const tag = title.match(/(?:^|\s)#([\p{L}\p{N}_-]{2,24})/u);
    if (tag) { const m = myAreas.find(a => a.n.toLowerCase() === tag[1].toLowerCase()); if (m) { area = area || m.n; title = title.replace(tag[0], '').trim() || title; } }
    const whoName = q.other ? (($('#qwho')?.value ?? q.who) || '').trim() : '', fu = okDate($('#qfu')?.value) ? $('#qfu').value : q.fu;
    // Someone in one of your groups: the task is theirs to do (you follow it in Waiting). Anyone else: you wait on them.
    const member = whoName && [...people.keys()].find(i => i !== me && (people.get(i) || '').toLowerCase() === whoName.toLowerCase());
    if (member) to = member;
    const wsteps = q.other && !member ? [{ text: title, kind: 'wait', who: whoName || null, followUp: fu }] : p.steps;
    const t = newTask({ title, from: me, to, deadline: dl, priority: pr, steps: wsteps }, today(), me); t.area = area || null;
    $('#qin').value = ''; $('#qfor').value = ''; qWhen = qDate = qArea = qWho = qOther = qFu = null; newAreaAt = null; addOpen = false; persist(t); renderParse(); $('#qbtn').hidden = true; ironPop('Fresh waffle', t.title);
    if (to === me) { showToast(q.other ? 'In Waiting' + (whoName ? ' on ' + whoName : '') + '. I’ll remind you to follow up ' + relDay(fu, today()) : q.w === 'today' ? 'Added to Today' : q.w === 'date' ? 'Added for ' + fmt(dl) : 'Added to Anytime', true); return; }
    showToast(to !== me ? 'Asked ' + nameOf(to) + '. It’s in Waiting so you can follow up.' : 'Added ' + t.title);
    if (!['home', 'today', 'all'].includes(view)) location.hash = 'home';
    return;
  }
  if (f.id === 'emailForm' || f.id === 'phoneForm') return;
  const v = f.s?.value || '';
  if (f.dataset.form === 'habit') return habitSubmit(f);
  if (f.dataset.form === 'area') { if (addArea(v)) { renderSheet(); render(); setTimeout(() => $('#sheet [data-form=area] input')?.focus(), 20); } return; }
  if (f.dataset.form === 'fam') { if (!v.trim()) return f.s.focus(); const { error } = await sb.rpc('create_family', { fname: v }); if (error) return showToast('Could not create group: ' + error.message); await loadFamilies(); render(); showToast('Group “' + v.trim() + '” made. Tap Invite to send its link.'); return; }
  if (f.dataset.form === 'grpren') { const n = v.trim().slice(0, 40); if (n) { const { error } = await sb.from('families').update({ name: n }).eq('id', f.dataset.fid); if (error) return showToast('Could not rename: ' + error.message); } grpEdit = null; await loadFamilies(); render(); return; }
  if (f.dataset.form === 'pw') { pwSave(v); return; }
  if (f.dataset.form === 'person') { personSave(f); return; }
  if (f.dataset.form === 'pnew') { const n = v.trim(); if (!n) return f.s.focus(); if (!contactOf(n)) { const c = await saveContact({ name: n }); if (!c) return; } render(); return openSheet('_p:' + n); }
  if (f.dataset.form === 'remind') { const t = tasks.get(openId); if (t) remindSave(t, new FormData(f)); return; }
  if (f.dataset.form === 'gcal') { const url = v.trim(); if (!url) return; gcalBusy = true; renderSheet(); try { const r = await api('/api/gcal', { action: 'link', url }); profile.gcal = true; profile.gcal_auto = true; profile.gcal_synced = new Date().toISOString(); showToast(r.added ? 'Linked. ' + r.added + ' meeting' + (r.added > 1 ? 's' : '') + ' added for the next 7 days.' : 'Linked. No meetings in the next 7 days.'); await loadAll(); } catch (e) { showToast(e.message); } gcalBusy = false; return renderSheet(); }
  if (f.dataset.form === 'name') { const n = v.trim().slice(0, 40); const { error } = await sb.from('profiles').update({ name: n }).eq('id', me); if (error) return showToast('Could not save: ' + error.message); profile.name = n; people.set(me, n); showToast('Saved'); return; }
  if (f.dataset.form === 'next') { const t = tasks.get(f.closest('[data-id]').dataset.id); if (!v.trim()) return f.s.focus(); addNext(t, v); ironPop('New square', t.title); if (openId?.startsWith('_n')) closeSheet(); }
  else if (f.dataset.form === 'addst' && v.trim()) { sheetEdit(x => { const a = cur(x); if (a && isAuto(x, a) && x.steps.filter(s => !s.done).length === 1) x.steps = x.steps.filter(s => s !== a); for (const p of splitSteps(v)) { const prev = [...x.steps].reverse().find(y => !y.done && !isAuto(x, y)); const s = normStep({ text: p[0].toUpperCase() + p.slice(1), kind: /^(wait|await|hear back)/i.test(p) ? 'wait' : 'do', at: addAt || null, after: addAfter && prev ? prev.id : null }); const had = cur(x); x.steps.push(s); if (!had) { enter(s); x.done = false; } log(x, 'Added step: ' + s.text); } }, true); ironPop(splitSteps(v).length > 1 ? splitSteps(v).length + ' new squares' : 'New square', tasks.get(openId)?.title || ''); setTimeout(() => $('#sheet [name=s]')?.focus(), 0); }
});
$('#qin').addEventListener('focus', renderParse);
$('#addBtn').onclick = () => toggleAdd();
$('#qin').addEventListener('keydown', e => { if (e.key === 'Escape') { $('#qin').value = ''; toggleAdd(false); } });
$('#parse').addEventListener('mousedown', e => { if (e.target.closest('[data-act=qw],[data-act=qarea],[data-act=newarea]')) e.preventDefault(); });
// Enter in a "new category" box makes it and selects it; it never submits the task
document.addEventListener('keydown', e => {
  if (!e.target.matches?.('.newarea')) return;
  if (e.key === 'Escape') { newAreaAt = null; e.target.id === 'qnewarea' ? renderParse() : renderSheet(); return; }
  if (e.key !== 'Enter') return; e.preventDefault();
  const n = addArea(e.target.value), q = e.target.id === 'qnewarea'; newAreaAt = null;
  if (q) { if (n) qArea = n; renderParse(); $('#qin').focus(); } else { if (n) sheetEdit(x => { x.area = n; }, true); else renderSheet(); }
});
$('#parse').addEventListener('input', e => { if (e.target.id === 'qwho') qWho = e.target.value; });
$('#parse').addEventListener('change', e => { if (e.target.id === 'qfu' && okDate(e.target.value)) { qWho = $('#qwho')?.value ?? qWho; qFu = e.target.value; renderParse(); return; } if (e.target.id === 'qdate' && okDate(e.target.value)) { qDate = e.target.value; qWhen = 'date'; renderParse(); $('#qin').focus(); } });
$('#qin').addEventListener('blur', () => setTimeout(() => { if (document.activeElement?.id !== 'qdate') renderParse(); }, 150));
$('#parse').addEventListener('click', e => { if (e.target.id === 'qfu') { try { e.target.showPicker(); } catch {} } });
$('#qin').addEventListener('input', () => { const ty = !!$('#qin').value.trim(); $('#qfor').hidden = true; $('#qbtn').hidden = !ty; renderParse(); });
document.addEventListener('keydown', e => { if (cine && e.key === 'ArrowRight') return cineGo(cine.k + 1); if (cine && e.key === 'ArrowLeft') return cineGo(cine.k - 1); if (e.key === 'Escape') { if (cine) return cineClose(); if (openId) closeSheet(); else if (menuId) { menuId = null; render(); } } else if ((e.key === 'n' || e.key === '/') && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName) && !openId && me) { e.preventDefault(); $('#qin').focus(); } else if ((e.key === 'Enter' || e.key === ' ') && e.target.matches?.('.ev, .pk')) { e.preventDefault(); e.target.dispatchEvent(new MouseEvent('click', { bubbles: true })); } });
$('#scrim').addEventListener('click', e => { if (e.target.id === 'scrim') closeSheet(); });
$('#gear').onclick = async () => { await loadProfile(); openSheet('_settings'); };
addEventListener('hashchange', () => { const h = location.hash.slice(1); if (VIEWS[h]) { view = h; menuId = null; render(); scrollTo(0, 0); } });
let lastDay = today(); setInterval(() => { if (today() !== lastDay) { lastDay = today(); curPlan = null; render(); } }, 60000);

// "More" on phones: every list, plus bills and settings
let moreLists = {};
const MOREI = '<svg viewBox="0 0 16 16" fill="currentColor"><circle cx="3.5" cy="8" r="1.4"/><circle cx="8" cy="8" r="1.4"/><circle cx="12.5" cy="8" r="1.4"/></svg>';
function renderMoreSheet() {
  const L = moreLists, row = (k) => '<a class="mrow" href="#' + k + '" data-act="close"><i>' + IC[k] + '</i><span>' + L[k][0] + '</span>' + (L[k][1] ? '<b>' + L[k][1] + '</b>' : '') + '<em>›</em></a>';
  $('#sheet').innerHTML = '<div class="hd"><span class="meta">More</span><button class="btn sm ghost" data-act="close">Close</button></div><div class="mlist">' + ['today', 'anytime', 'waiting', 'upcoming', 'all', 'done'].map(row).join('') + '</div><div class="mlist">' +
    '<button class="mrow" data-act="import"><i>' + IC.done + '</i><span>Bring in bills</span><em>›</em></button><button class="mrow" data-act="msettings"><i>' + MOREI + '</i><span>Settings</span><em>›</em></button></div>';
}

/* ---------- password, so a second device doesn't need the email link ---------- */
const hasPw = () => !!session?.user?.user_metadata?.has_pw;
const pwForm = label => '<form class="pwf" data-form="pw"><input type="password" name="s" minlength="8" required placeholder="At least 8 characters" autocomplete="new-password" aria-label="New password" data-nomic="1"><button class="btn sm go" type="submit">' + label + '</button></form>';
async function pwSave(v) {
  if (v.length < 8) return showToast('Use at least 8 characters');
  const { data, error } = await sb.auth.updateUser({ password: v, data: { has_pw: true } });
  if (error) return showToast('Could not save the password: ' + error.message);
  if (data?.user) session.user = data.user; try { localStorage.setItem('waffle.pw', '1'); } catch {}
  showToast('Password saved. Sign in with your email and password on any device.'); render(); if (openId === '_settings') renderSheet();
}

/* ---------- first-time tour, led by Toffee ---------- */
const TOUR = [
  [null, 'Hi, I’m Toffee', 'Not long ago I had an empty café on a quiet street, one waffle iron that coughs, and a big idea: every time you finish something, I make you a waffle. It’s been a bit quiet in here. Shall I show you round?'],
  ['#addBtn', 'Add a task', 'One line is enough. Then pick When, Who and, if you like, a Category. Anything you don’t give a day goes to Anytime, so Today stays short and honest. Tap the mic in any box to speak instead of typing.'],
  ['.plate3', 'Today’s plate', 'Only what needs you today. Each task shows its next small step, not the whole mountain. Tick the step and I’ll ask what comes next. Big things get done one square at a time.'],
  ['.pnext, .ovr, .plate3', 'Inside a task', 'Tap any task. The little waffle fills a square per step. Add steps, give one a day with Schedule, or say a step can only start after another. The tick at the top right finishes the whole thing.'],
  ['.minis a[href="#waiting"], #tabs a[href="#waiting"]', 'Waiting on someone', 'When someone else is doing it, choose Someone else and a check-in day. It sits here, out of your way, and on that day I’ll ask: done, nudged, or will you take it over? Nothing quietly goes stale.'],
  ['.hwfs2, .hslim, .hempty', 'Habits', 'Each habit is a small waffle for this week. Streaks count weeks you hit your goal, so one missed day never wipes out your progress. Tap a day you forgot to fill it in.'],
  ['#btabs a[href="#family"], #tabs a[href="#family"]', 'Groups and People', 'Share tasks with a group and you both see every step. People who aren’t on Waffle can still be given things: save their WhatsApp number and remind them in one tap.'],
  ['#btabs a[href="#menu"], #tabs a[href="#menu"]', 'Menu', 'Your tasks sorted by your own categories. You name them; nothing is guessed for you.'],
  ['.srvd, #btabs a[href="#cafe"], #tabs a[href="#cafe"]', 'The café', 'Every finished task is a waffle served. Waffles unlock toppings, fix up the café, and bring in regulars, starting with Mrs Hedgehog, who counts her blueberries. Each one is a new chapter.'],
  ['#buddy', 'That’s me', 'Tap me whenever you’re stuck. I’ll be here, by the iron. Go on, finish one small thing. The first waffle’s on the house.'],
];
let tourI = -1;
function tourStart() { if (view !== 'home') location.hash = 'home'; closeSheet?.(); tourI = 0; setTimeout(tourShow, 250); }
function tourEnd() { tourI = -1; $('#tour')?.remove(); try { localStorage.setItem('waffle.tour', '1'); } catch {} }
function tourShow() {
  let el = $('#tour'); if (!el) { el = document.createElement('div'); el.id = 'tour'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); document.body.appendChild(el); }
  const [sel, h, txt] = TOUR[tourI], tgt = sel && sel.split(',').map(q => [...document.querySelectorAll(q)].find(x => x.getBoundingClientRect().width)).find(Boolean);
  if (tgt) tgt.scrollIntoView({ block: 'center', behavior: 'instant' in document.documentElement.style ? 'instant' : 'auto' });
  const r0 = tgt?.getBoundingClientRect(), pad = 8, last = tourI === TOUR.length - 1;
  // tall targets (a long habit list): spotlight the top part only, so the card still fits
  const r = r0 && { top: r0.top, left: r0.left, width: r0.width, height: Math.min(r0.height, innerHeight * 0.3), get bottom() { return this.top + this.height; } };
  const hole = r ? '<div class="thole" style="top:' + (r.top - pad) + 'px;left:' + (r.left - pad) + 'px;width:' + (r.width + pad * 2) + 'px;height:' + (r.height + pad * 2) + 'px"></div>' : '<div class="thole none"></div>';
  const below = r && r.top + r.height / 2 < innerHeight / 2;
  const pos = !r ? 'top:50%;transform:translate(-50%,-50%)' : below ? 'top:' + Math.min(r.bottom + 18, innerHeight - 240) + 'px' : 'bottom:' + Math.min(innerHeight - r.top + 18, innerHeight - 240) + 'px';
  el.innerHTML = hole + '<div class="tcard" style="' + pos + '"><div class="tbear" aria-hidden="true">' + PAL_FACE + '</div><div class="tbody"><small>' + (tourI + 1) + ' of ' + TOUR.length + '</small><h3>' + esc(h) + '</h3><p>' + esc(txt) + '</p>' +
    '<div class="tdots">' + TOUR.map((_, i) => '<i class="' + (i === tourI ? 'on' : '') + '"></i>').join('') + '</div><div class="tacts"><button class="lnk quiet" data-tour="skip">Skip tour</button><span></span>' + (tourI ? '<button class="btn sm ghost" data-tour="back">Back</button>' : '') + '<button class="btn sm go" data-tour="next">' + (last ? 'Let’s go' : 'Next') + '</button></div></div></div>';
  // keep the card on screen and off the spotlight: put it on whichever side has more room
  const card = el.querySelector('.tcard'), ch = card.getBoundingClientRect().height;
  if (r) { const up = r.top - pad - 12, down = innerHeight - r.bottom - pad - 12; card.style.transform = ''; card.style.bottom = 'auto';
    card.style.top = (down >= ch || down >= up ? Math.min(r.bottom + pad + 12, innerHeight - ch - 8) : Math.max(8, r.top - pad - 12 - ch)) + 'px'; }
  el.querySelector('[data-tour=next]').focus();
}
const PAL_FACE = '<svg viewBox="0 0 40 40"><circle cx="9" cy="10" r="6" fill="#a8692e"/><circle cx="31" cy="10" r="6" fill="#a8692e"/><circle cx="9" cy="10" r="3" fill="#e9b98a"/><circle cx="31" cy="10" r="3" fill="#e9b98a"/><circle cx="20" cy="22" r="15" fill="#b87736"/><ellipse cx="20" cy="27" rx="7" ry="5.5" fill="#ecc79c"/><circle cx="14.5" cy="19" r="1.8" fill="#2b1a0e"/><circle cx="25.5" cy="19" r="1.8" fill="#2b1a0e"/><ellipse cx="20" cy="24.5" rx="2.4" ry="1.7" fill="#2b1a0e"/><path d="M17.5 28.5q2.5 2 5 0" stroke="#2b1a0e" stroke-width="1.2" fill="none" stroke-linecap="round"/></svg>';
document.addEventListener('click', e => {
  const b = e.target.closest('[data-tour]'); if (!b) return; e.stopPropagation();
  const a = b.dataset.tour; if (a === 'skip') return tourEnd();
  if (a === 'back') tourI = Math.max(0, tourI - 1); else if (tourI >= TOUR.length - 1) return tourEnd(); else tourI++;
  tourShow();
}, true);
document.addEventListener('keydown', e => { if (tourI < 0) return; if (e.key === 'Escape') tourEnd(); else if (e.key === 'ArrowRight') $('#tour [data-tour=next]')?.click(); else if (e.key === 'ArrowLeft' && tourI) $('#tour [data-tour=back]')?.click(); });
addEventListener('resize', () => { if (tourI >= 0) tourShow(); });
// New accounts see it once; anyone can replay it from Settings
function tourMaybe() { let seen = false; try { seen = !!localStorage.getItem('waffle.tour'); } catch {} const fresh = Date.now() - Date.parse(session?.user?.created_at || 0) < 3 * 864e5; if (!seen && fresh) setTimeout(tourStart, 900); }

/* ---------- voice typing ---------- */
// A mic appears inside whichever text box you're in. Uses the browser's own speech recognition (free, no key).
// Chrome/Edge send the audio to Google or Microsoft to turn it into text; Safari does it on Apple's side. Firefox has none, so no mic.
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
const micOk = el => el && !el.disabled && !el.readOnly && !el.dataset.nomic && (el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && /^(text|search|)$/.test(el.getAttribute('type') || '')));
let micBtn = null, micFor = null, rec = null;
function micPlace() {
  if (!micBtn || !micFor || !document.contains(micFor)) { if (micBtn && !rec) micBtn.hidden = true; return; }
  const r = micFor.getBoundingClientRect();
  if (!r.width) { micBtn.hidden = true; return; }
  micBtn.hidden = false;
  micBtn.style.top = (r.top + (micFor.tagName === 'TEXTAREA' ? 6 : (r.height - 30) / 2)) + 'px';
  micBtn.style.left = (r.right - 34) + 'px';
}
function micStop() { try { rec?.stop(); } catch {} }
function micStart() {
  const el = micFor; if (!el) return;
  if (rec) return micStop();
  rec = new SR(); rec.lang = localStorage.getItem('waffle.lang') || 'en-IN'; rec.interimResults = true; rec.continuous = false;
  const base = el.value, at = el.selectionStart ?? base.length, pre = base.slice(0, at), post = base.slice(el.selectionEnd ?? at);
  const sep = pre && !/\s$/.test(pre) ? ' ' : '';
  rec.onresult = e => {
    let txt = ''; for (const r of e.results) txt += r[0].transcript;
    txt = txt.trim(); if (!pre.trim() && txt) txt = txt[0].toUpperCase() + txt.slice(1);
    el.value = pre + sep + txt + post; const c = (pre + sep + txt).length; try { el.setSelectionRange(c, c); } catch {}
    el.dispatchEvent(new Event('input', { bubbles: true }));
  };
  rec.onerror = e => { if (e.error === 'not-allowed' || e.error === 'service-not-allowed') showToast('Allow the microphone for this site to talk instead of type'); else if (e.error === 'no-speech') showToast('Didn’t catch that. Tap the mic and try again.'); else if (e.error !== 'aborted') showToast('Voice typing stopped (' + e.error + ')'); };
  rec.onend = () => { rec = null; micBtn.classList.remove('on'); if (document.activeElement !== el) micBtn.hidden = true; else el.dispatchEvent(new Event('change', { bubbles: true })); };
  micBtn.classList.add('on');
  try { rec.start(); } catch { rec = null; micBtn.classList.remove('on'); }
}
if (SR) {
  micBtn = document.createElement('button'); micBtn.type = 'button'; micBtn.className = 'mic'; micBtn.hidden = true; micBtn.setAttribute('aria-label', 'Talk instead of typing');
  micBtn.innerHTML = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3" fill="currentColor"/><path d="M6 11a6 6 0 0 0 12 0M12 17v4M9 21h6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
  micBtn.addEventListener('pointerdown', e => e.preventDefault()); // keep the text box focused
  micBtn.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); micStart(); });
  document.body.appendChild(micBtn);
  document.addEventListener('focusin', e => { if (micOk(e.target)) { if (rec && micFor !== e.target) micStop(); micFor = e.target; micFor.classList.add('hasmic'); micPlace(); } });
  document.addEventListener('focusout', e => { if (e.target === micFor) setTimeout(() => { if (document.activeElement !== micFor && !rec) micBtn.hidden = true; }, 150); });
  addEventListener('scroll', micPlace, true); addEventListener('resize', micPlace);
  new MutationObserver(() => requestAnimationFrame(micPlace)).observe(document.body, { childList: true, subtree: true });
}

/* ---------- boot ---------- */
async function loadProfile() { loadContacts(); loadAreas().then(() => { if (mode !== 'loading') render(); }); const { data } = await sb.rpc('me'); profile = data || profile || { name: '' }; if (me) people.set(me, profile.name || 'You'); }
function showAuth() {
  $('#app').hidden = true; $('#auth').hidden = false;
  const join = new URLSearchParams(location.search).get('join'); if (join) { localStorage.setItem('chains.join', join); $('#joinNote').hidden = false; }
  $('#phoneForm').hidden = !cfg.phoneAuth;
  $('#google').hidden = !cfg.googleAuth; $('.or').hidden = !cfg.googleAuth;
  const redirectTo = location.origin + '/';
  $('#google').onclick = () => sb.auth.signInWithOAuth({ provider: 'google', options: { redirectTo } });
  // Email + password. New people create an account here; "Forgot password?" emails a one-time sign-in link (set a new password in Settings).
  let signUp = false;
  const pwMode = () => { const f = $('#emailForm'); f.pw.autocomplete = signUp ? 'new-password' : 'current-password'; f.pw.minLength = signUp ? 8 : 6; f.pw.placeholder = signUp ? 'Choose a password (8+ characters)' : 'Password'; $('#emailBtn').textContent = signUp ? 'Create account' : 'Sign in'; $('#pwToggle').textContent = signUp ? 'Have an account? Sign in' : 'New here? Create an account'; $('#forgot').hidden = signUp; };
  pwMode(); $('#pwToggle').onclick = () => { signUp = !signUp; pwMode(); $('#authMsg').textContent = ''; $('#emailForm').email.focus(); };
  $('#forgot').onclick = async () => { const email = $('#emailForm').email.value.trim(); if (!email) { $('#authMsg').textContent = 'Type your email first, then tap Forgot password.'; return $('#emailForm').email.focus(); }
    const { error } = await sb.auth.signInWithOtp({ email, options: { emailRedirectTo: redirectTo, shouldCreateUser: false } }); if (error) { $('#authMsg').textContent = /not found|signups/i.test(error.message) ? 'No account with that email yet. Tap “New here? Create an account”.' : error.message; return; }
    showSent(email, 'reset'); };
  // After sign-up (or a forgotten password) the form is swapped for a clear "Check your email" panel
  let sentTo = null, sentKind = null;
  const showSent = (email, kind) => { sentTo = email; sentKind = kind; $('#emailForm').hidden = true; $('#authMsg').textContent = ''; $('#sentBox').hidden = false;
    $('#sentTxt').innerHTML = kind === 'signup' ? 'We sent a confirmation link to <b>' + esc(email) + '</b>. Tap it to confirm your account, then sign in here with your email and password.<br><small>Not there? Check Spam or Promotions.</small>' : 'We sent a sign-in link to <b>' + esc(email) + '</b>. Tap it to sign in, then set a new password in Settings.<br><small>Not there? Check Spam or Promotions.</small>'; };
  $('#sentBack').onclick = () => { $('#sentBox').hidden = true; $('#emailForm').hidden = false; signUp = false; pwMode(); $('#authMsg').textContent = ''; };
  $('#sentResend').onclick = async () => { const b = $('#sentResend'); b.disabled = true; b.textContent = 'Sending…';
    const { error } = sentKind === 'signup' ? await sb.auth.resend({ type: 'signup', email: sentTo, options: { emailRedirectTo: redirectTo } }) : await sb.auth.signInWithOtp({ email: sentTo, options: { emailRedirectTo: redirectTo, shouldCreateUser: false } });
    b.textContent = error ? (/rate|seconds/i.test(error.message) ? 'Please wait a minute, then try again' : error.message) : 'Sent again'; setTimeout(() => { b.disabled = false; b.textContent = 'Send the email again'; }, 30000); };
  $('#emailForm').onsubmit = async e => { e.preventDefault(); const email = e.target.email.value.trim(), password = e.target.pw.value, btn = $('#emailBtn'), label = btn.textContent; $('#authMsg').textContent = '';
    btn.disabled = true; btn.textContent = signUp ? 'Creating your account…' : 'Signing in…';
    try {
      if (signUp) {
        const { data, error } = await sb.auth.signUp({ email, password, options: { emailRedirectTo: redirectTo, data: { has_pw: true } } });
        if (error) { $('#authMsg').textContent = /registered|exists/i.test(error.message) ? 'You already have an account. Sign in, or tap Forgot password.' : /rate/i.test(error.message) ? 'Too many emails just now. Please try again in a few minutes.' : error.message; return; }
        if (data.user && !data.user.identities?.length) { signUp = false; pwMode(); $('#authMsg').textContent = 'You already have an account. Sign in, or tap Forgot password.'; return; }
        if (!data.session) showSent(email, 'signup');
        return;
      }
      const { error } = await sb.auth.signInWithPassword({ email, password });
      if (error) { if (/confirm/i.test(error.message)) return showSent(email, 'signup'); $('#authMsg').textContent = /invalid/i.test(error.message) ? 'Email or password doesn’t match. Never set a password? Tap Forgot password.' : error.message; }
    } catch (err) { $('#authMsg').textContent = 'Couldn’t reach Waffle. Check your connection and try again.'; }
    finally { btn.disabled = false; btn.textContent = label; }
  };
  $('#codeForm').onsubmit = async e => { e.preventDefault(); const f = e.target, token = f.code.value.replace(/\D/g, ''); if (token.length < 6) { $('#authMsg').textContent = 'The code has 6 digits.'; return; } const { error } = await sb.auth.verifyOtp({ email: f.dataset.email, token, type: 'email' }); if (error) $('#authMsg').textContent = /expired|invalid/i.test(error.message) ? 'That code didn’t work or has expired. Send a new email and use the newest code.' : error.message; };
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
  render(); await loadProfile(); await loadAll(); subscribe(); await loadHabits(); buddyWake(); gcalSync(false); tourMaybe();
  if (profile && !profile.tz) { /* default set in DB */ }
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone; if (tz && profile?.tz !== tz) sb.from('profiles').update({ tz }).eq('id', me);
}
(async () => {
  try { cfg = await (await fetch('/api/config')).json(); } catch { cfg = {}; }
  if (!cfg.supabaseUrl) { document.body.innerHTML = '<div class="empty" style="margin:40px">The app is not configured yet. Add SUPABASE_URL and SUPABASE_ANON_KEY in Vercel, then redeploy.</div>'; return; }
  sb = createClient(cfg.supabaseUrl, cfg.supabaseAnonKey);
  const { data: { session: s } } = await sb.auth.getSession();
  if (s) start(s); else showAuth();
  sb.auth.onAuthStateChange((ev, s2) => { if (s2) { session = s2; if (!me) setTimeout(() => { if (!me) start(s2); }, 0); } });
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
})();
document.addEventListener('click', e => { const d = e.target.closest('.aot input[type=date], .pick input[type=date]'); if (d) { try { d.showPicker(); } catch {} } });
