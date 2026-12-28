import { EmailError, type InlineAttachment } from "./serialize";
export type OutgoingTest = { to: string[]; subject: string; html: string; text: string; inlineAttachments: InlineAttachment[] };
/** Implemented by the host application. The SDK never sends mail on its own. */
export interface MailboxAdapter { sendTest(msg: OutgoingTest): Promise<{ id: string }>; }
const ADDR = /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/;
/** Sends a test email only after an explicit confirmation callback returns true; the host adapter performs authorisation. */
export async function sendTestEmail(adapter: MailboxAdapter | undefined, msg: OutgoingTest, confirm: (summary: { to: string[]; subject: string; bytes: number }) => boolean | Promise<boolean>): Promise<{ id: string }> {
  if (!adapter) throw new EmailError("NOT_CONFIGURED", "No mailbox adapter configured; test sending is disabled");
  if (!msg.to.length || !msg.to.every((a) => ADDR.test(a)) || msg.to.length > 10) throw new EmailError("INVALID_INPUT", "Provide 1-10 valid recipient addresses");
  const ok = await confirm({ to: msg.to, subject: msg.subject, bytes: new TextEncoder().encode(msg.html).length });
  if (ok !== true) throw new EmailError("CONFIRMATION_REQUIRED", "Sending a test email requires explicit confirmation");
  try { return await adapter.sendTest(msg); } catch (e) { throw new EmailError("SEND_FAILED", "Test email could not be sent", e); }
}
