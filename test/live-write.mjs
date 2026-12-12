// Live write test: saves one draft to yourself, creates, edits and deletes one test event.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { fileURLToPath } from 'node:url';

const transport = new StdioClientTransport({
  command: process.execPath,
  args: [fileURLToPath(new URL('../src/index.js', import.meta.url))],
  env: { ...process.env },
  stderr: 'inherit',
});
const client = new Client({ name: 'live-write', version: '1' });
await client.connect(transport);

async function call(name, args = {}) {
  const t = Date.now();
  const r = await client.callTool({ name, arguments: args });
  const text = r.content[0].text;
  console.log(`\n## ${name} (${Date.now() - t} ms)${r.isError ? ' ERROR' : ''}`);
  if (r.isError) { console.log(text); return null; }
  return JSON.parse(text);
}

// 1. Draft
const to = process.env.TEST_TO;
const draft = await call('mail_create_draft', { to, subject: 'icloud-mcp test', body: 'Test draft from icloud-mcp. Safe to delete.' });
console.log(draft);
const found = await call('mail_search', { folder: draft?.folder || 'Drafts', subject: 'icloud-mcp test', limit: 5 });
console.log(found?.messages);
if (found?.messages?.[0]) {
  const msg = await call('mail_read', { folder: draft.folder, uid: found.messages[0].uid });
  console.log({ from: msg?.from, to: msg?.to, subject: msg?.subject, body: msg?.body?.trim() });
}

// 2. Event: tomorrow 09:00-09:30 local time
const start = new Date(); start.setDate(start.getDate() + 1); start.setHours(9, 0, 0, 0);
const end = new Date(start.getTime() + 30 * 60e3);
const created = await call('calendar_create_event', { calendar: 'Calendar', title: 'icloud-mcp test', start: start.toISOString(), end: end.toISOString(), location: 'Nowhere' });
console.log(created);
const dayStart = new Date(start); dayStart.setHours(0, 0, 0, 0);
const dayEnd = new Date(dayStart.getTime() + 864e5);
const listed = await call('calendar_list_events', { start: dayStart.toISOString(), end: dayEnd.toISOString() });
const mine = listed?.events.find((e) => e.url === created?.url);
console.log(mine ? { title: mine.title, start: mine.start, end: mine.end, location: mine.location } : 'NOT FOUND in listing');
if (created) {
  console.log(await call('calendar_update_event', { url: created.url, title: 'icloud-mcp test (edited)', start: new Date(start.getTime() + 60 * 60e3).toISOString() }));
  const again = await call('calendar_list_events', { start: dayStart.toISOString(), end: dayEnd.toISOString() });
  const e2 = again?.events.find((e) => e.url === created.url);
  console.log(e2 ? { title: e2.title, start: e2.start.local, end: e2.end.local } : 'NOT FOUND after edit');
  console.log(await call('calendar_delete_event', { url: created.url }));
  const after = await call('calendar_list_events', { start: dayStart.toISOString(), end: dayEnd.toISOString() });
  console.log('still present after delete:', Boolean(after?.events.find((e) => e.url === created.url)));
}
await client.close();
