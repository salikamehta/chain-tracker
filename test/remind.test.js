// The invite a reminder sends: right times in India, all-day when there is no time.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
mock.module('../lib/db.js', { namedExports: { db: () => ({}) } });
const { inviteIcs } = await import('../lib/remind.js');
const t = { id: 't1', title: 'Physio, Shreyas', deadline: '2026-12-18', notes: '' };
test('timed invite in UTC', () => {
  const ics = inviteIcs(t, { name: 'Shreyas', email: 's@example.com', time: '17:30' }, { name: 'Salika', email: 'me@example.com' }, 'Asia/Kolkata');
  assert.match(ics, /DTSTART:20261218T120000Z/); assert.match(ics, /DTEND:20261218T130000Z/);
  assert.match(ics, /METHOD:REQUEST/); assert.match(ics, /SUMMARY:Physio\\, Shreyas/); assert.match(ics, /ATTENDEE;CN=Shreyas;.*mailto:s@example.com/);
});
test('all-day when no time', () => {
  const ics = inviteIcs(t, { email: 's@example.com' }, { email: 'me@example.com' }, 'Asia/Kolkata');
  assert.match(ics, /DTSTART;VALUE=DATE:20261218/); assert.match(ics, /DTEND;VALUE=DATE:20261219/);
});
