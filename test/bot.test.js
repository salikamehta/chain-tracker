// Runs the WhatsApp webhook with a fake database, fake WhatsApp and a scripted Claude reply.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';

const ME = 'u-salika', DAD = 'u-dad';
const store = { profiles: [], tasks: [], family_members: [{ family_id: 'f', user_id: ME }, { family_id: 'f', user_id: DAD }], wa_seen: [] };
function q(table) {
  const f = []; let op = 'select', payload, single = false;
  const b = {
    select() { return b; }, eq(k, v) { f.push(r => r[k] === v); return b; }, in(k, vs) { f.push(r => vs.includes(r[k])); return b; },
    not(k, _o, v) { f.push(r => r[k] !== v); return b; }, order() { return b; }, limit() { return b; },
    or(expr) { const parts = expr.split(',').map(p => p.split('.eq.')); f.push(r => parts.some(([k, v]) => r[k] === v)); return b; },
    maybeSingle() { single = true; return b; },
    insert(row) { op = 'insert'; payload = row; return b; }, update(row) { op = 'update'; payload = row; return b; },
    then(res) {
      const rows = store[table];
      if (op === 'insert') { if (table === 'wa_seen' && rows.some(r => r.id === payload.id)) return res({ error: { code: '23505' } }); rows.push({ ...payload, updated_at: new Date().toISOString() }); return res({ error: null }); }
      const hit = rows.filter(r => f.every(x => x(r)));
      if (op === 'update') { hit.forEach(r => Object.assign(r, payload)); return res({ error: null }); }
      return res({ data: single ? (hit[0] || null) : hit.map(r => ({ ...r })), error: null });
    },
  };
  return b;
}
const sent = []; let scripted;
mock.module('../lib/db.js', { namedExports: { db: () => ({ from: q }), json: () => {}, userFrom: () => null } });
mock.module('../lib/whatsapp.js', { namedExports: { sendText: async (to, t) => { sent.push({ to, t }); return true; }, markRead: () => {}, validSignature: () => true } });
let lastPrompt;
mock.module('../lib/claude.js', { namedExports: { askJSON: async a => { lastPrompt = a; return scripted(a); }, obj: p => ({ properties: p }), nullable: t => ({ type: [t, 'null'] }) } });
const { POST } = await import('../api/whatsapp.js');

let n = 0;
const say = (from, text) => POST(new Request('https://app.test/api/whatsapp', { method: 'POST', body: JSON.stringify({ entry: [{ changes: [{ value: { messages: [{ id: 'm' + (++n), from, type: 'text', text: { body: text } }] } }] }] }) }));
const ctx = () => JSON.parse(lastPrompt.messages.at(-1).content.match(/<tracker>\n(.*)\n<\/tracker>/s)[1]);
const act = (type, x = {}) => ({ type, task_id: null, title: null, step_text: null, step_kind: 'do', date: null, priority: 0, assignee_id: null, note: null, ...x });

test('unlinked number gets sign-up instructions, then links with a code', async () => {
  store.profiles.push({ id: ME, name: 'Salika', tz: 'Asia/Kolkata', phone: null, link_code: '123456', link_code_expires: new Date(Date.now() + 6e5).toISOString(), wa_context: [] },
    { id: DAD, name: 'Papa', tz: 'Asia/Kolkata', phone: '919900000002', wa_context: [] });
  await say('919900000001', 'hi');
  assert.match(sent.at(-1).t, /sign in at https:\/\/app.test/);
  await say('919900000001', 'LINK 123456');
  assert.match(sent.at(-1).t, /Linked, Salika/);
  assert.equal(store.profiles[0].phone, '919900000001');
});

test('creates a task from a plain message', async () => {
  scripted = () => ({ actions: [act('create_task', { title: 'Renew car insurance', date: '2026-12-20' })], reply: 'Added *Renew car insurance*, due 20 Dec.' });
  await say('919900000001', 'renew car insurance by 20th');
  assert.equal(store.tasks.length, 1); assert.equal(store.tasks[0].deadline, '2026-12-20');
  assert.equal(sent.at(-1).t, 'Added *Renew car insurance*, due 20 Dec.');
});

test('an update completes the step and adds a waiting step', async () => {
  scripted = a => { const id = ctx().open_tasks[0].id; return { actions: [act('complete_step', { task_id: id }), act('add_step', { task_id: id, step_text: 'Wait for agent quote', step_kind: 'wait' })], reply: 'Nice, 1 step done. Waiting on the quote; I\'ll remind you in 3 days.' }; };
  await say('919900000001', 'called the agent, waiting for a quote');
  const steps = store.tasks[0].steps;
  assert.equal(steps.length, 2); assert.ok(steps[0].done); assert.equal(steps[1].kind, 'wait'); assert.ok(steps[1].followUp);
  assert.equal(store.profiles[0].wa_context.length, 4, 'keeps conversation context');
});

test('asking dad creates a task assigned to him and pings him', async () => {
  scripted = () => ({ actions: [act('create_task', { title: 'Pay electricity bill', assignee_id: DAD })], reply: 'Asked Papa to pay the electricity bill.' });
  await say('919900000001', 'ask papa to pay the electricity bill');
  const t = store.tasks.find(t => t.title === 'Pay electricity bill');
  assert.equal(t.assignee_id, DAD); assert.equal(t.owner_id, ME);
  assert.ok(sent.some(s => s.to === '919900000002' && /Salika asked you/.test(s.t)));
});

test('dad replies done, Salika is told', async () => {
  store.profiles[1].phone = '919900000002';
  scripted = () => { const id = ctx().open_tasks.find(t => t.title === 'Pay electricity bill').id; return { actions: [act('finish_task', { task_id: id })], reply: 'Done ✅' }; };
  await say('919900000002', 'paid it');
  assert.ok(store.tasks.find(t => t.title === 'Pay electricity bill').done);
  assert.ok(sent.some(s => s.to === '919900000001' && /Papa updated \*Pay electricity bill\*: all done/.test(s.t)));
});

test('made-up task ids are ignored safely', async () => {
  scripted = () => ({ actions: [act('finish_task', { task_id: 'nope' })], reply: 'Done.' });
  await say('919900000001', 'finished it');
  assert.match(sent.at(-1).t, /could not find that task/);
});

test('duplicate deliveries are processed once', async () => {
  const before = sent.length;
  const body = JSON.stringify({ entry: [{ changes: [{ value: { messages: [{ id: 'dup1', from: '919900000001', type: 'text', text: { body: 'x' } }] } }] }] });
  scripted = () => ({ actions: [], reply: 'ok' });
  await POST(new Request('https://app.test/api/whatsapp', { method: 'POST', body }));
  await POST(new Request('https://app.test/api/whatsapp', { method: 'POST', body }));
  assert.equal(sent.length, before + 1);
});
