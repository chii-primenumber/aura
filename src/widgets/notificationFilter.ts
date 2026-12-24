import type { MailSummary } from './mailStore';

export interface WindowsToast {
  id: string;
  app: string;
  title: string;
  detail: string;
  time: number;
}

const normalize = (text: string) => text.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();

// Windows exposes display text, not the IMAP message ID. Require matching
// subject + sender, or a known mail client with a close delivery timestamp.
export function excludeWidgetMail(rows: WindowsToast[], messages: MailSummary[]) {
  if (!messages.length || !rows.length) return rows;
  const subjects = new Map<string, MailSummary[]>();
  for (const mail of messages) {
    const key = normalize(mail.subject);
    if (!key) continue;
    const group = subjects.get(key);
    if (group) group.push(mail);
    else subjects.set(key, [mail]);
  }
  return rows.filter(row => {
    const lines = [row.title, ...row.detail.split('\n')].map(normalize);
    const client = /outlook|gmail|thunderbird|foxmail|邮箱|邮件|\bmail\b/i.test(row.app);
    return !lines.some(line => subjects.get(line)?.some(mail =>
      [mail.fromEmail, mail.fromName].some(sender => {
        const name = normalize(sender);
        return name && lines.some(other => other !== line && (other === name || other.includes('<' + name + '>')));
      }) || (client && Math.abs(row.time - mail.dateTs * 1000) <= 15 * 60_000)
    ));
  });
}
