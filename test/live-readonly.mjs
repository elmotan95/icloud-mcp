// Live read-only smoke test. Spawns the server and calls only read tools.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { fileURLToPath } from 'node:url';

const transport = new StdioClientTransport({
  command: process.execPath,
  args: [fileURLToPath(new URL('../src/index.js', import.meta.url))],
  env: { ...process.env },
  stderr: 'inherit',
});
const client = new Client({ name: 'live-test', version: '1' });
await client.connect(transport);

async function call(name, args = {}) {
  const t = Date.now();
  const r = await client.callTool({ name, arguments: args });
  const text = r.content[0].text;
  console.log(`\n## ${name} (${Date.now() - t} ms)${r.isError ? ' ERROR' : ''}`);
  return r.isError ? (console.log(text), null) : JSON.parse(text);
}

const folders = await call('mail_list_folders');
if (folders) console.log(folders.map((f) => `${f.path} [${f.specialUse || '-'}] ${f.messages ?? '?'} msgs, ${f.unseen ?? '?'} unread`).join('\n'));

const inbox = await call('mail_search', { limit: 3 });
if (inbox) {
  console.log(`total in INBOX: ${inbox.total}`);
  for (const m of inbox.messages) console.log(`uid ${m.uid} | ${m.date} | ${m.from} | ${m.subject}`);
}

const cals = await call('calendar_list');
if (cals) console.log(cals.map((c) => `${c.name}`).join('\n'));

const now = new Date();
const week = new Date(now.getTime() + 7 * 864e5);
const evs = await call('calendar_list_events', { start: now.toISOString(), end: week.toISOString() });
if (evs) {
  console.log(`events next 7 days: ${evs.count}`);
  for (const e of evs.events.slice(0, 10)) console.log(e.error ? `parse error: ${e.error}` : `${e.start.local || e.start.date} | ${e.title} | ${e.calendar}${e.recurring ? ' (recurring)' : ''}`);
}
await client.close();
