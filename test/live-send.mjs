// Live send test: sends the draft with subject "icloud-mcp test" from Drafts, then checks Sent and INBOX.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { fileURLToPath } from 'node:url';

const client = new Client({ name: 'live-send', version: '1' });
await client.connect(new StdioClientTransport({
  command: process.execPath,
  args: [fileURLToPath(new URL('../src/index.js', import.meta.url))],
  env: { ...process.env, ICLOUD_ALLOW_SEND: '1' },
  stderr: 'inherit',
}));
async function call(name, args = {}) {
  const t = Date.now();
  const r = await client.callTool({ name, arguments: args });
  console.log(`\n## ${name} (${Date.now() - t} ms)${r.isError ? ' ERROR' : ''}`);
  if (r.isError) { console.log(r.content[0].text); return null; }
  return JSON.parse(r.content[0].text);
}
const drafts = await call('mail_search', { folder: 'Drafts', subject: 'icloud-mcp test', limit: 5 });
console.log(drafts?.messages.map((m) => ({ uid: m.uid, to: m.to, subject: m.subject })));
if (drafts?.messages.length !== 1) { console.log('Expected exactly one test draft; not sending.'); process.exit(1); }
console.log(await call('mail_send_draft', { uid: drafts.messages[0].uid, subject: 'icloud-mcp test' }));
await new Promise((r) => setTimeout(r, 15000));
const sent = await call('mail_search', { folder: 'Sent Messages', subject: 'icloud-mcp test', limit: 5 });
console.log('copies in Sent Messages:', sent?.total, sent?.messages.map((m) => m.date));
const inbox = await call('mail_search', { folder: 'INBOX', subject: 'icloud-mcp test', limit: 5 });
console.log('arrived in INBOX:', inbox?.total, inbox?.messages.map((m) => ({ from: m.from, date: m.date })));
const left = await call('mail_search', { folder: 'Drafts', subject: 'icloud-mcp test', limit: 5 });
console.log('drafts left:', left?.total);
await client.close();
