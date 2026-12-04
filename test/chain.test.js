import assert from 'node:assert/strict';
import { parseQuick, newTask, completeStep, addStep, finishTask, cur, inToday, toRow, fromRow, followedUp, todayIn } from '../public/chain.js';

const T = '2026-12-04'; // a Friday
let q = parseQuick('Renew health insurance by dec 20 !', T);
assert.equal(q.title, 'Renew health insurance'); assert.equal(q.deadline, '2026-12-20'); assert.equal(q.priority, 1);
q = parseQuick('Passport: book slot > gather docs > wait for police check by fri', T);
assert.equal(q.title, 'Passport'); assert.equal(q.steps.length, 3); assert.equal(q.steps[2].kind, 'wait'); assert.equal(q.deadline, '2026-12-11');
assert.equal(parseQuick('pay bill by 20th dec', T).deadline, '2026-12-20');

const t = newTask({ title: 'Renew car insurance', from: 'a', to: 'a' }, T, 'a');
assert.equal(cur(t).text, 'Renew car insurance'); assert.ok(inToday(t, T));
completeStep(t, T, 'a');
assert.equal(cur(t), undefined); assert.ok(inToday(t, T), 'a chain with no next step asks what is next');
addStep(t, T, 'Wait for quote', 'wait', 'a');
assert.equal(cur(t).followUp, '2026-12-07'); assert.ok(!inToday(t, T), 'waits leave Today until follow-up');
followedUp(t, '2026-12-07', 'a'); assert.equal(cur(t).nudges, 1);
finishTask(t, 'a'); assert.ok(t.done);
const back = fromRow({ ...toRow(t), updated_at: new Date().toISOString(), created_at: new Date().toISOString() });
assert.equal(back.steps.length, 2); assert.ok(back.done);
assert.match(todayIn('Asia/Kolkata'), /^\d{4}-\d\d-\d\d$/);
console.log('chain tests passed');
