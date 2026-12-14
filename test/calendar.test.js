// Checks the private calendar feed: right person, dated tasks and follow-ups only, valid all-day events.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';

const TOK = 'a'.repeat(40);
const store = {
  profiles: [{ id: 'u1', cal_token: TOK }, { id: 'u2', cal_token: 'b'.repeat(40) }],
  tasks: [
    { id: 't1', owner_id: 'u1', assignee_id: 'u1', title: 'Car service, Tiago', deadline: '2026-12-23', done: false, priority: 0, steps: [{ id: 's1', text: 'Take car in', kind: 'do' }], log: [] },
    { id: 't2', owner_id: 'u1', assignee_id: 'u1', title: 'Insurance', deadline: null, done: false, priority: 0, steps: [{ id: 's2', text: 'Wait for quote', kind: 'wait', followUp: '2026-12-16' }], log: [] },
    { id: 't3', owner_id: 'u1', assignee_id: 'u1', title: 'Someday thing', deadline: null, done: false, priority: 0, steps: [{ id: 's3', text: 'x', kind: 'do' }], log: [] },
    { id: 't4', owner_id: 'u2', assignee_id: 'u2', title: 'Not mine', deadline: '2026-12-20', done: false, priority: 0, steps: [], log: [] },
  ],
};
function q(table) {
  const f = []; let single = false;
  const b = { select() { return b; }, eq(k, v) { f.push(r => r[k] === v); return b; }, maybeSingle() { single = true; return b; },
    then(res) { const hit = store[table].filter(r => f.every(x => x(r))); return res({ data: single ? hit[0] || null : hit, error: null }); } };
  return b;
}
mock.module('../lib/db.js', { namedExports: { db: () => ({ from: q }) } });
const { GET } = await import('../api/calendar.js');

test('feed lists my dated tasks and follow-ups as all-day events', async () => {
  const r = await GET(new Request('https://x/api/calendar?t=' + TOK)); const body = await r.text();
  assert.equal(r.status, 200); assert.match(r.headers.get('content-type'), /text\/calendar/);
  assert.match(body, /DTSTART;VALUE=DATE:20261223\r\nDTEND;VALUE=DATE:20261224/);
  assert.match(body, /SUMMARY:Car service\\, Tiago/);
  assert.match(body, /SUMMARY:Follow up: Insurance/); assert.match(body, /DTSTART;VALUE=DATE:20261216/);
  assert.doesNotMatch(body, /Someday thing|Not mine/);
  assert.equal((body.match(/BEGIN:VEVENT/g) || []).length, 2);
});
test('bad or unknown links get nothing', async () => {
  assert.equal((await GET(new Request('https://x/api/calendar?t=nope'))).status, 404);
  assert.equal((await GET(new Request('https://x/api/calendar?t=' + 'c'.repeat(40)))).status, 404);
});
