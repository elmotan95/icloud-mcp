// Reads settings from environment variables and the app-specific password
// from the macOS Keychain. The password is never read from a file or env var.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);

export const KEYCHAIN_SERVICE = 'icloud-mcp';

// ICLOUD_EMAIL is the Apple Account email: used for CalDAV and as the Keychain account.
// ICLOUD_MAIL_ADDRESS is the @icloud.com / @me.com address: used for IMAP and SMTP.
// They are the same when the Apple Account itself is an iCloud address.
const email = process.env.ICLOUD_EMAIL || '';
const mailAddress = process.env.ICLOUD_MAIL_ADDRESS || email;

export const config = {
  email,
  mailAddress,
  from: process.env.ICLOUD_FROM || mailAddress,
  allowSend: process.env.ICLOUD_ALLOW_SEND === '1',
  // iCloud may already file a copy in Sent; set to 0 if you see duplicates.
  saveSent: process.env.ICLOUD_SAVE_SENT !== '0',
};

let cachedPassword;

export async function getPassword() {
  if (cachedPassword) return cachedPassword;
  if (!config.email) {
    throw new Error('ICLOUD_EMAIL is not set. Add it to the MCP server env.');
  }
  try {
    const { stdout } = await run('security', [
      'find-generic-password', '-s', KEYCHAIN_SERVICE, '-a', config.email, '-w',
    ]);
    cachedPassword = stdout.trim();
    return cachedPassword;
  } catch {
    throw new Error(
      `No Keychain item found for service "${KEYCHAIN_SERVICE}" and account "${config.email}". ` +
      `Add it with: security add-generic-password -s ${KEYCHAIN_SERVICE} -a ${config.email} -w`,
    );
  }
}
