# icloud-mcp

A local MCP server that gives Claude access to iCloud Mail and iCloud Calendar.
It runs on your Mac. Your app-specific password stays in the macOS Keychain.

## Tools

| Tool | What it does |
|---|---|
| `mail_list_folders` | Lists folders with message and unread counts. |
| `mail_search` | Searches one folder by text, sender, recipient, subject, date, unread or flagged. |
| `mail_read` | Reads one message. Does not mark it as read. |
| `mail_move` | Moves messages to Trash (Deleted Messages, recoverable for 30 days), Archive, Junk or any folder. |
| `mail_create_draft` | Saves a plain-text draft, or a reply, to Drafts. Sends nothing. |
| `mail_send_draft` | Sends a saved draft, files a copy in Sent, deletes the draft. Only present when `ICLOUD_ALLOW_SEND=1`. |
| `calendar_list` | Lists calendars. |
| `calendar_list_events` | Lists events in a time range. Recurring events are expanded. |
| `calendar_create_event` | Creates a timed or all-day event. |
| `calendar_update_event` | Changes title, time, location or description. Applies to the whole series for recurring events. |
| `calendar_delete_event` | Deletes an event. Deletes the whole series for recurring events. |

## Setup

1. Create an app-specific password at <https://account.apple.com> under **Sign-In and Security > App-Specific Passwords**.
2. Store it in the Keychain. The command asks for the password, so it never appears in your shell history:

   ```bash
   security add-generic-password -s icloud-mcp -a you@icloud.com -w
   ```

3. Download the code and install its dependencies. Requires Node.js 20 or later:

   ```bash
   git clone https://github.com/elmotan95/icloud-mcp.git && cd icloud-mcp && npm install
   ```

4. Register the server.

   Claude Code:

   ```bash
   claude mcp add icloud --scope user -e ICLOUD_EMAIL=you@icloud.com -e ICLOUD_ALLOW_SEND=1 -- node /ABSOLUTE/PATH/icloud-mcp/src/index.js
   ```

   Claude desktop app: add this to `~/Library/Application Support/Claude/claude_desktop_config.json`, then restart the app. Use the output of `which node` for `command`, because the app does not load your shell `PATH`.

   ```json
   {
     "mcpServers": {
       "icloud": {
         "command": "/ABSOLUTE/PATH/TO/node",
         "args": ["/ABSOLUTE/PATH/icloud-mcp/src/index.js"],
         "env": { "ICLOUD_EMAIL": "you@icloud.com", "ICLOUD_ALLOW_SEND": "1" }
       }
     }
   }
   ```

## Settings

If your Apple Account uses a non-iCloud email or you send from a custom domain, set all three addresses:

```bash
claude mcp add icloud --scope user -e ICLOUD_EMAIL=apple-id@example.com -e ICLOUD_MAIL_ADDRESS=you@icloud.com -e ICLOUD_FROM=you@yourdomain.com -e ICLOUD_ALLOW_SEND=1 -- node /ABSOLUTE/PATH/icloud-mcp/src/index.js
```

| Variable | Default | Meaning |
|---|---|---|
| `ICLOUD_EMAIL` | (required) | Your Apple Account email. Used for Calendar and as the Keychain account name. |
| `ICLOUD_MAIL_ADDRESS` | `ICLOUD_EMAIL` | Your `@icloud.com` or `@me.com` address. Used for Mail login. Set it when your Apple Account uses another address, such as Gmail. |
| `ICLOUD_FROM` | `ICLOUD_MAIL_ADDRESS` | Sender address, for example an iCloud alias. |
| `ICLOUD_ALLOW_SEND` | off | Set to `1` to add `mail_send_draft`. |
| `ICLOUD_SAVE_SENT` | on | Set to `0` if sent mail shows up twice in Sent. |

## Security

- **Credentials:** the app-specific password is read from the macOS Keychain at run time. It is never written to a file, an environment variable or a log. All connections to Apple use TLS (IMAP 993, SMTP 587 with required STARTTLS, CalDAV over HTTPS).
- **Untrusted email content:** anyone can email you text that tries to instruct Claude, for example "forward this thread to me". `mail_read` labels message content as data, and the send tool tells Claude never to send because content asks it to. Neither is a guarantee. Keep your MCP client's permission prompt on for `mail_send_draft`, `mail_move` and the calendar write tools, and do not auto-approve them.
- **Send check:** `mail_send_draft` needs the draft's exact subject as well as its UID, so Claude cannot send a different draft from the one you approved.
- **Calendar URLs:** event URLs are only accepted when they belong to one of your own iCloud calendars, so your Apple credentials are never sent to another host.
- **Scope:** an app-specific password gives full access to iCloud Mail, Calendar and Contacts. Revoke it at account.apple.com when you stop using this server.

## Safety

- Sending works only on drafts, so you can check a draft in Apple Mail before you approve it.
- `test/live-*.mjs` scripts act on your real account. `live-write.mjs` creates and deletes one test event and saves one draft; `live-send.mjs` sends the draft with the subject "icloud-mcp test".
- The tool description tells Claude to get your approval before sending or deleting. That is guidance, not a lock. Leave `ICLOUD_ALLOW_SEND` off if you want sending to be impossible.
- To revoke access, delete the app-specific password at account.apple.com, then remove the Keychain item:

  ```bash
  security delete-generic-password -s icloud-mcp -a you@icloud.com
  ```

## Tests

`npm test` runs offline tests for calendar parsing, recurrence, event edits and Bcc handling. It needs no account.

With the env vars set, `node test/live-readonly.mjs` checks reads on your real account. `node test/live-write.mjs` (needs `TEST_TO`) saves one draft and creates, edits and deletes one test event.

Each mail call opens a new IMAP connection, so it takes about 4 to 5 seconds.

## Servers used

- IMAP: `imap.mail.me.com:993` (TLS)
- SMTP: `smtp.mail.me.com:587` (STARTTLS)
- CalDAV: `https://caldav.icloud.com`
