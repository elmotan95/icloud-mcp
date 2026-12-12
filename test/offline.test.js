// Offline tests: no network, no credentials.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import MailComposer from 'nodemailer/lib/mail-composer';
import { simpleParser } from 'mailparser';
import { buildEventIcs, applyUpdate, eventsFromObject } from '../src/calendar.js';

const range = (a, b) => [new Date(a), new Date(b)];

test('timed event round-trips in UTC', () => {
  const ics = buildEventIcs({ uid: 'U1', title: 'Lunch, with; Sam', start: '2026-12-15T12:00:00+07:00', end: '2026-12-15T13:00:00+07:00', location: 'Cafe' });
  assert.match(ics, /DTSTART:20261215T050000Z/);
  assert.ok(ics.includes(String.raw`SUMMARY:Lunch\, with\; Sam`));
  const [ev] = eventsFromObject({ url: 'u', data: ics }, ...range('2026-12-15', '2026-12-16'), 'Home');
  assert.equal(ev.title, 'Lunch, with; Sam');
  assert.equal(ev.start.iso, '2026-12-15T05:00:00.000Z');
  assert.equal(ev.allDay, false);
});

test('all-day event uses VALUE=DATE and defaults to one day', () => {
  const ics = buildEventIcs({ uid: 'U2', title: 'Holiday', start: '2026-12-25' });
  assert.match(ics, /DTSTART;VALUE=DATE:20261225/);
  assert.match(ics, /DTEND;VALUE=DATE:20261226/);
  const [ev] = eventsFromObject({ url: 'u', data: ics }, ...range('2026-12-25T00:00:00Z', '2026-12-26T00:00:00Z'), 'Home');
  assert.deepEqual(ev.start, { date: '2026-12-25' });
  assert.equal(ev.allDay, true);
});

test('rejects end before start', () => {
  assert.throws(() => buildEventIcs({ uid: 'x', title: 't', start: '2026-12-15T10:00:00Z', end: '2026-12-15T09:00:00Z' }));
});

const RECURRING = `BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VTIMEZONE
TZID:Asia/Jakarta
BEGIN:STANDARD
DTSTART:19700101T000000
TZOFFSETFROM:+0700
TZOFFSETTO:+0700
END:STANDARD
END:VTIMEZONE
BEGIN:VEVENT
UID:R1
SUMMARY:Standup
DTSTART;TZID=Asia/Jakarta:20261201T090000
DTEND;TZID=Asia/Jakarta:20261201T091500
RRULE:FREQ=DAILY;COUNT=10
EXDATE;TZID=Asia/Jakarta:20261203T090000
END:VEVENT
BEGIN:VEVENT
UID:R1
RECURRENCE-ID;TZID=Asia/Jakarta:20261204T090000
SUMMARY:Standup (moved)
DTSTART;TZID=Asia/Jakarta:20261204T100000
DTEND;TZID=Asia/Jakarta:20261204T101500
END:VEVENT
END:VCALENDAR`;

test('recurring events expand with timezone, EXDATE and exceptions', () => {
  const evs = eventsFromObject({ url: 'u', data: RECURRING }, ...range('2026-12-02T00:00:00Z', '2026-12-06T00:00:00Z'), 'Work');
  assert.deepEqual(evs.map((e) => [e.start.iso, e.title]), [
    ['2026-12-02T02:00:00.000Z', 'Standup'],
    ['2026-12-04T03:00:00.000Z', 'Standup (moved)'],
    ['2026-12-05T02:00:00.000Z', 'Standup'],
  ]);
  assert.ok(evs.every((e) => e.recurring));
});

test('update keeps duration, bumps sequence, clears location', () => {
  const ics = buildEventIcs({ uid: 'U3', title: 'Call', start: '2026-12-15T10:00:00Z', end: '2026-12-15T10:30:00Z', location: 'Zoom' });
  const { ics: out, title } = applyUpdate(ics, { title: 'Call v2', start: '2026-12-16T08:00:00Z', location: '' });
  assert.equal(title, 'Call v2');
  assert.match(out, /DTSTART:20261216T080000Z/);
  assert.match(out, /DTEND:20261216T083000Z/);
  assert.match(out, /SEQUENCE:1/);
  assert.doesNotMatch(out, /LOCATION/);
});

test('update on a TZID series keeps it parseable', () => {
  const { ics } = applyUpdate(RECURRING, { title: 'Daily standup' });
  const evs = eventsFromObject({ url: 'u', data: ics }, ...range('2026-12-01T00:00:00Z', '2026-12-02T00:00:00Z'), 'Work');
  assert.equal(evs[0].title, 'Daily standup');
  assert.equal(evs[0].start.iso, '2026-12-01T02:00:00.000Z');
});

test('draft keeps Bcc; rebuilt send message strips it from headers', async () => {
  const draft = new MailComposer({ from: 'me@icloud.com', to: 'a@x.com', bcc: 'secret@x.com', subject: 'Hi', text: 'Body' }).compile();
  draft.keepBcc = true;
  const parsed = await simpleParser(await draft.build());
  assert.equal(parsed.bcc.text, 'secret@x.com');
  const sendMsg = new MailComposer({ from: 'me@icloud.com', to: parsed.to.text, bcc: parsed.bcc.text, subject: parsed.subject, text: parsed.text }).compile();
  const raw = (await sendMsg.build()).toString();
  assert.doesNotMatch(raw, /secret@x\.com/);
  assert.deepEqual(sendMsg.getEnvelope().to.sort(), ['a@x.com', 'secret@x.com']);
});

test('refuses to move a recurring series', () => {
  assert.throws(() => applyUpdate(RECURRING, { start: '2026-12-01T03:00:00Z' }), /recurring/);
});
