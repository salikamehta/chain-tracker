import assert from 'node:assert/strict';
import { parseQuick, newTask, completeStep, addStep, finishTask, cur, inToday, toRow, fromRow, followedUp, todayIn, whenOf } from '../public/chain.js';

const T = '2026-12-04'; // a Friday
let q = parseQuick('Renew health insurance by dec 20 !', T);
assert.equal(q.title, 'Renew health insurance'); assert.equal(q.deadline, '2026-12-20'); assert.equal(q.priority, 2);
q = parseQuick('Passport: book slot > gather docs > wait for police check by fri', T);
assert.equal(q.title, 'Passport'); assert.equal(q.steps.length, 3); assert.equal(q.steps[2].kind, 'wait'); assert.equal(q.deadline, '2026-12-11');
assert.equal(parseQuick('pay bill by 20th dec', T).deadline, '2026-12-20');

assert.equal(parseQuick('Call plumber today', T).priority, 2); assert.equal(parseQuick('Call plumber today', T).title, 'Call plumber');
assert.equal(parseQuick('Dentist on 18 dec', T).deadline, '2026-12-18'); assert.equal(parseQuick('Dentist on 18 dec', T).title, 'Dentist');
assert.equal(parseQuick('Buy gift tomorrow', T).deadline, '2026-12-05');
assert.equal(parseQuick('Read about mutual funds', T).deadline, null); assert.equal(parseQuick('Read about mutual funds', T).priority, 0);
assert.equal(whenOf(newTask({ title: 'x', from: 'a', to: 'a' }, T, 'a')), 'anytime');
assert.ok(!inToday(newTask({ title: 'Someday', from: 'a', to: 'a' }, T, 'a'), T), 'anytime tasks stay off Today');
assert.ok(inToday(newTask({ title: 'Dated', from: 'a', to: 'a', deadline: T }, T, 'a'), T), 'due today shows on Today');
assert.ok(!inToday(newTask({ title: 'Later', from: 'a', to: 'a', deadline: '2026-12-10' }, T, 'a'), T), 'future dates wait');

const t = newTask({ title: 'Renew car insurance', from: 'a', to: 'a', priority: 2 }, T, 'a');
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

// step dates and "after" links
{
  const t = fromRow(toRow(newTask({ title: 'Visa', steps: [{ id: 'a', text: 'Book slot', at: '2026-12-10' }, { id: 'b', text: 'Print form' }, { id: 'c', text: 'Attend', after: 'a' }] }, T)));
  assert.equal(t.steps[0].at, '2026-12-10'); assert.equal(t.steps[2].after, 'a');
  assert.equal(cur(t, T).id, 'b'); // a is planned later, c waits for a
  t.steps[1].done = true; assert.equal(cur(t, T).id, 'a'); // nothing else can start
  assert.equal(inToday(t, T), false); // a is planned for the 10th
  assert.equal(inToday(t, '2026-12-10'), true);
  t.steps[0].done = true; assert.equal(cur(t, T).id, 'c');
}
console.log('step dates ok');
