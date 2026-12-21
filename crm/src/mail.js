// Email through the hotel's own mailbox (SMTP settings in hPanel). Without them, nothing is sent and the CRM still works.
import nodemailer from 'nodemailer';

export function createMailer(smtp, { log = console } = {}) {
  if (!smtp) return { configured: false, send: async () => false };
  const transport = nodemailer.createTransport({
    host: smtp.host, port: smtp.port, secure: smtp.secure,
    auth: smtp.user ? { user: smtp.user, pass: smtp.pass } : undefined,
  });
  return {
    configured: true,
    async send({ to, subject, text }) {
      try {
        await transport.sendMail({ from: smtp.from, to, subject, text });
        return true;
      } catch (err) {
        log.error('[mail] Could not send:', err?.message || err);
        return false;
      }
    },
  };
}
