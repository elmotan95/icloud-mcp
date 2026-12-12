// iCloud Calendar over CalDAV.
import { randomUUID } from 'node:crypto';
import { createDAVClient } from 'tsdav';
import ICAL from 'ical.js';
import { config, getPassword } from './config.js';

const SERVER = 'https://caldav.icloud.com';
const MAX_OCCURRENCES = 2000;
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

let clientPromise;
function getClient() {
  clientPromise ??= (async () => createDAVClient({
    serverUrl: SERVER,
    credentials: { username: config.email, password: await getPassword() },
    authMethod: 'Basic',
    defaultAccountType: 'caldav',
  }))().catch((err) => {
    clientPromise = undefined; // Allow a retry after a failed login.
    throw err;
  });
  return clientPromise;
}

async function getEventCalendars() {
  const client = await getClient();
  const all = await client.fetchCalendars();
  return all.filter((c) => !c.components || c.components.includes('VEVENT'));
}

const nameOf = (c) => (typeof c.displayName === 'string' ? c.displayName : c.url);

async function resolveCalendar(ref) {
  const calendars = await getEventCalendars();
  if (!ref) {
    if (calendars.length === 1) return calendars[0];
    throw new Error(`Name a calendar. Available: ${calendars.map(nameOf).join(', ')}`);
  }
  const hit = calendars.find((c) => c.url === ref || nameOf(c).toLowerCase() === ref.toLowerCase());
  if (!hit) throw new Error(`No calendar "${ref}". Available: ${calendars.map(nameOf).join(', ')}`);
  return hit;
}

async function calendarForEventUrl(url) {
  const calendars = await getEventCalendars();
  const hit = calendars.find((c) => url.startsWith(c.url));
  if (!hit) throw new Error(`The event URL does not belong to any of your calendars: ${url}`);
  return hit;
}

export async function listCalendars() {
  const calendars = await getEventCalendars();
  return calendars.map((c) => ({
    name: nameOf(c),
    url: c.url,
    color: c.calendarColor || null,
  }));
}

function formatTime(t) {
  if (t.isDate) return { date: t.toString() };
  const d = t.toJSDate();
  return {
    iso: d.toISOString(),
    local: d.toLocaleString('en-GB', {
      weekday: 'short', day: 'numeric', month: 'short', year: 'numeric',
      hour: '2-digit', minute: '2-digit', timeZoneName: 'short',
    }),
  };
}

function registerTimezones(comp) {
  for (const vtz of comp.getAllSubcomponents('vtimezone')) {
    try { ICAL.TimezoneService.register(vtz); } catch { /* already registered or invalid */ }
  }
}

function toOutput(event, start, end, url, calendarName, instance) {
  return {
    title: event.summary || '(no title)',
    start: formatTime(start),
    end: end ? formatTime(end) : null,
    allDay: start.isDate,
    location: event.location || null,
    description: event.description ? event.description.slice(0, 2000) : null,
    calendar: calendarName,
    recurring: event.isRecurring() || Boolean(instance),
    url,
    uid: event.uid,
  };
}

// Expands one calendar object (an .ics file) into the occurrences inside [rangeStart, rangeEnd).
export function eventsFromObject(obj, rangeStart, rangeEnd, calendarName) {
  const comp = new ICAL.Component(ICAL.parse(obj.data));
  registerTimezones(comp);
  const vevents = comp.getAllSubcomponents('vevent');
  const master = vevents.find((v) => !v.hasProperty('recurrence-id'));
  const out = [];
  const inRange = (s, e) => s.toJSDate() < rangeEnd && (e ? e.toJSDate() : s.toJSDate()) > rangeStart;

  if (!master) {
    // The server sent only exception instances.
    for (const v of vevents) {
      const ev = new ICAL.Event(v);
      if (inRange(ev.startDate, ev.endDate)) out.push(toOutput(ev, ev.startDate, ev.endDate, obj.url, calendarName, true));
    }
    return out;
  }

  const event = new ICAL.Event(master);
  for (const v of vevents) if (v !== master) event.relateException(v);

  if (!event.isRecurring()) {
    if (inRange(event.startDate, event.endDate)) {
      out.push(toOutput(event, event.startDate, event.endDate, obj.url, calendarName, false));
    }
    return out;
  }

  const it = event.iterator();
  for (let i = 0, next; i < MAX_OCCURRENCES && (next = it.next()); i++) {
    if (next.toJSDate() >= rangeEnd) break;
    const occ = event.getOccurrenceDetails(next);
    if (inRange(occ.startDate, occ.endDate)) {
      out.push(toOutput(occ.item, occ.startDate, occ.endDate, obj.url, calendarName, true));
    }
  }
  return out;
}

export async function listEvents({ calendar, start, end }) {
  const rangeStart = new Date(start);
  const rangeEnd = new Date(end);
  if (Number.isNaN(+rangeStart) || Number.isNaN(+rangeEnd)) throw new Error('start and end must be valid dates.');
  if (rangeEnd <= rangeStart) throw new Error('end must be after start.');

  const client = await getClient();
  const calendars = calendar ? [await resolveCalendar(calendar)] : await getEventCalendars();
  const events = [];
  for (const cal of calendars) {
    const objects = await client.fetchCalendarObjects({
      calendar: cal,
      timeRange: { start: rangeStart.toISOString(), end: rangeEnd.toISOString() },
    });
    for (const obj of objects) {
      if (!obj.data) continue;
      try {
        events.push(...eventsFromObject(obj, rangeStart, rangeEnd, nameOf(cal)));
      } catch (err) {
        events.push({ url: obj.url, error: `Could not parse event: ${err.message}` });
      }
    }
  }
  events.sort((a, b) => sortKey(a).localeCompare(sortKey(b)));
  return { count: events.length, events };
}

const sortKey = (e) => e.start?.iso || e.start?.date || '';

// Converts user input into an ICAL.Time: "YYYY-MM-DD" becomes an all-day date, anything else a UTC time.
function parseInputTime(value) {
  if (DATE_ONLY.test(value)) return ICAL.Time.fromDateString(value);
  const d = new Date(value);
  if (Number.isNaN(+d)) throw new Error(`Invalid date or time: ${value}`);
  return ICAL.Time.fromJSDate(d, true);
}

function defaultEnd(start) {
  const end = start.clone();
  if (start.isDate) end.adjust(1, 0, 0, 0);
  else end.adjust(0, 1, 0, 0);
  return end;
}

function setTimeProp(vevent, name, time) {
  vevent.removeAllProperties(name);
  const prop = new ICAL.Property(name, vevent);
  if (time.isDate) prop.resetType('date');
  prop.setValue(time);
  vevent.addProperty(prop);
}

function stamp(vevent) {
  const now = ICAL.Time.fromJSDate(new Date(), true);
  vevent.updatePropertyWithValue('dtstamp', now);
  vevent.updatePropertyWithValue('last-modified', now);
}

export function buildEventIcs({ uid, title, start, end, location, description }) {
  const startTime = parseInputTime(start);
  const endTime = end ? parseInputTime(end) : defaultEnd(startTime);
  if (startTime.isDate !== endTime.isDate) throw new Error('start and end must both be dates or both be date-times.');
  if (endTime.compare(startTime) <= 0) throw new Error('end must be after start. For all-day events, end is the day after the last day.');

  const vcal = new ICAL.Component(['vcalendar', [], []]);
  vcal.updatePropertyWithValue('prodid', '-//icloud-mcp//EN');
  vcal.updatePropertyWithValue('version', '2.0');
  const vevent = new ICAL.Component('vevent');
  vevent.updatePropertyWithValue('uid', uid);
  vevent.updatePropertyWithValue('summary', title);
  if (location) vevent.updatePropertyWithValue('location', location);
  if (description) vevent.updatePropertyWithValue('description', description);
  setTimeProp(vevent, 'dtstart', startTime);
  setTimeProp(vevent, 'dtend', endTime);
  vevent.updatePropertyWithValue('sequence', 0);
  stamp(vevent);
  vcal.addSubcomponent(vevent);
  return vcal.toString();
}

export async function createEvent({ calendar, title, start, end, location, description }) {
  const cal = await resolveCalendar(calendar);
  const uid = randomUUID().toUpperCase();
  const iCalString = buildEventIcs({ uid, title, start, end, location, description });
  const client = await getClient();
  const filename = `${uid}.ics`;
  const res = await client.createCalendarObject({ calendar: cal, iCalString, filename });
  if (!res.ok) throw new Error(`iCloud refused the event: HTTP ${res.status} ${await res.text().catch(() => '')}`);
  return { created: true, calendar: nameOf(cal), url: new URL(filename, cal.url).href, uid, title };
}

async function fetchObject(url) {
  const cal = await calendarForEventUrl(url);
  const client = await getClient();
  const [obj] = await client.fetchCalendarObjects({ calendar: cal, objectUrls: [url] });
  if (!obj?.data) throw new Error(`No event found at ${url}`);
  return { client, cal, obj };
}

export function applyUpdate(ics, { title, start, end, location, description }) {
  const comp = new ICAL.Component(ICAL.parse(ics));
  registerTimezones(comp);
  const vevent = comp.getAllSubcomponents('vevent').find((v) => !v.hasProperty('recurrence-id'))
    || comp.getFirstSubcomponent('vevent');

  if (title !== undefined) vevent.updatePropertyWithValue('summary', title);
  if (location !== undefined) {
    if (location) vevent.updatePropertyWithValue('location', location);
    else vevent.removeAllProperties('location');
  }
  if (description !== undefined) {
    if (description) vevent.updatePropertyWithValue('description', description);
    else vevent.removeAllProperties('description');
  }
  if (start !== undefined || end !== undefined) {
    if (vevent.hasProperty('rrule')) {
      // Moving a series would orphan its exceptions and excluded dates.
      throw new Error('Cannot change the time of a recurring event here. Change it in the Calendar app. Title, location and description can be changed.');
    }
    const current = new ICAL.Event(vevent);
    const newStart = start !== undefined ? parseInputTime(start) : current.startDate;
    let newEnd;
    if (end !== undefined) newEnd = parseInputTime(end);
    else {
      // Keep the original duration when only the start moves.
      newEnd = newStart.clone();
      newEnd.addDuration(current.duration);
    }
    if (newStart.isDate !== newEnd.isDate) throw new Error('start and end must both be dates or both be date-times.');
    if (newEnd.compare(newStart) <= 0) throw new Error('end must be after start.');
    vevent.removeAllProperties('duration');
    setTimeProp(vevent, 'dtstart', newStart);
    setTimeProp(vevent, 'dtend', newEnd);
  }
  const seq = Number(vevent.getFirstPropertyValue('sequence') || 0);
  vevent.updatePropertyWithValue('sequence', seq + 1);
  stamp(vevent);

  return { ics: comp.toString(), title: vevent.getFirstPropertyValue('summary') };
}

export async function updateEvent({ url, ...fields }) {
  const { client, obj } = await fetchObject(url);
  const { ics, title } = applyUpdate(obj.data, fields);
  const res = await client.updateCalendarObject({ calendarObject: { url: obj.url, etag: obj.etag, data: ics } });
  if (!res.ok) throw new Error(`iCloud refused the update: HTTP ${res.status}. The event may have changed; list it again and retry.`);
  return { updated: true, url: obj.url, title };
}

export async function deleteEvent({ url }) {
  const { client, obj } = await fetchObject(url);
  const comp = new ICAL.Component(ICAL.parse(obj.data));
  const title = comp.getFirstSubcomponent('vevent')?.getFirstPropertyValue('summary') || '(no title)';
  const res = await client.deleteCalendarObject({ calendarObject: { url: obj.url, etag: obj.etag } });
  if (!res.ok) throw new Error(`iCloud refused the delete: HTTP ${res.status}.`);
  return { deleted: true, url: obj.url, title };
}
