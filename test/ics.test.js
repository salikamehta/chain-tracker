// Reads a Google-style calendar: one-off, all-day, weekly repeats with a skipped and a moved date, UTC times, cancelled.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { eventsBetween, cleanCalUrl } from '../lib/ics.js';

const ICS = `BEGIN:VCALENDAR\r
VERSION:2.0\r
BEGIN:VTIMEZONE\r
TZID:Asia/Kolkata\r
BEGIN:STANDARD\r
TZOFFSETFROM:+0530\r
TZOFFSETTO:+0530\r
DTSTART:19700101T000000\r
END:STANDARD\r
END:VTIMEZONE\r
BEGIN:VEVENT\r
DTSTART;TZID=Asia/Kolkata:20261215T103000\r
DTEND;TZID=Asia/Kolkata:20261215T110000\r
UID:one@google.com\r
SUMMARY:Dentist\\, Dr Rao\r
LOCATION:Bandra\r
BEGIN:VALARM\r
ACTION:DISPLAY\r
DESCRIPTION:This is an event reminder\r
END:VALARM\r
END:VEVENT\r
BEGIN:VEVENT\r
DTSTART;VALUE=DATE:20261217\r
DTEND;VALUE=DATE:20261218\r
UID:allday@google.com\r
SUMMARY:Mum's birthday\r
END:VEVENT\r
BEGIN:VEVENT\r
DTSTART;TZID=Asia/Kolkata:20261201T090000\r
DTEND;TZID=Asia/Kolkata:20261201T091500\r
RRULE:FREQ=WEEKLY;BYDAY=MO,WE\r
EXDATE;TZID=Asia/Kolkata:20261216T090000\r
UID:standup@google.com\r
SUMMARY:Stand\r
 up\r
END:VEVENT\r
BEGIN:VEVENT\r
DTSTART;TZID=Asia/Kolkata:20261221T120000\r
DTEND;TZID=Asia/Kolkata:20261221T121500\r
RECURRENCE-ID;TZID=Asia/Kolkata:20261221T090000\r
UID:standup@google.com\r
SUMMARY:Standup (moved)\r
END:VEVENT\r
BEGIN:VEVENT\r
DTSTART:20261216T043000Z\r
DTEND:20261216T053000Z\r
UID:utc@google.com\r
SUMMARY:Call with US team\r
END:VEVENT\r
BEGIN:VEVENT\r
DTSTART;TZID=Asia/Kolkata:20261218T150000\r
UID:gone@google.com\r
STATUS:CANCELLED\r
SUMMARY:Cancelled thing\r
END:VEVENT\r
BEGIN:VEVENT\r
DTSTART;TZID=Asia/Kolkata:20261101T080000\r
RRULE:FREQ=DAILY;COUNT=3\r
UID:old@google.com\r
SUMMARY:Old daily\r
END:VEVENT\r
END:VCALENDAR\r
`;

test('lists the week, in the person’s time', () => {
  const ev = eventsBetween(ICS, '2026-12-14', '2026-12-21', 'Asia/Kolkata');
  const s = ev.map(e => e.day + ' ' + (e.time || 'all') + ' ' + e.title);
  assert.deepEqual(s, [
    '2026-12-14 09:00 Standup',
    '2026-12-15 10:30 Dentist, Dr Rao',
    '2026-12-16 10:00 Call with US team',
    '2026-12-17 all Mum\'s birthday',
    '2026-12-21 12:00 Standup (moved)',
  ]);
  assert.equal(ev[1].end, '11:00'); assert.equal(ev[1].location, 'Bandra');
});

test('other time zone', () => {
  const ev = eventsBetween(ICS, '2026-12-15', '2026-12-16', 'Europe/London');
  assert.ok(ev.some(e => e.title === 'Dentist, Dr Rao' && e.time === '05:00'));
});

test('only private https calendar links from known providers', () => {
  assert.ok(cleanCalUrl('https://calendar.google.com/calendar/ical/x%40gmail.com/private-abc/basic.ics'));
  assert.ok(cleanCalUrl('webcal://p52-caldav.icloud.com/published/2/abc'));
  assert.equal(cleanCalUrl('http://calendar.google.com/x'), null);
  assert.equal(cleanCalUrl('https://evil.example/cal.ics'), null);
  assert.equal(cleanCalUrl('https://169.254.169.254/'), null);
});
