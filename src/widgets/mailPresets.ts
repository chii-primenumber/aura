export type MailSecurity = 'tls' | 'starttls';

export interface MailProviderPreset {
  id: string;
  label: string;
  domains: string[];
  imapHost: string;
  imapPort: number;
  imapSecurity: MailSecurity;
  smtpHost: string;
  smtpPort: number;
  smtpSecurity: MailSecurity;
}

export const MAIL_PRESETS: ReadonlyArray<MailProviderPreset> = [
  {
    id: 'qq',
    label: 'QQ',
    domains: ['qq.com', 'foxmail.com'],
    imapHost: 'imap.qq.com',
    imapPort: 993,
    imapSecurity: 'tls',
    smtpHost: 'smtp.qq.com',
    smtpPort: 465,
    smtpSecurity: 'tls',
  },
  {
    id: '163',
    label: '163',
    domains: ['163.com'],
    imapHost: 'imap.163.com',
    imapPort: 993,
    imapSecurity: 'tls',
    smtpHost: 'smtp.163.com',
    smtpPort: 465,
    smtpSecurity: 'tls',
  },
  {
    id: '126',
    label: '126',
    domains: ['126.com'],
    imapHost: 'imap.126.com',
    imapPort: 993,
    imapSecurity: 'tls',
    smtpHost: 'smtp.126.com',
    smtpPort: 465,
    smtpSecurity: 'tls',
  },
  {
    id: 'gmail',
    label: 'Gmail',
    domains: ['gmail.com', 'googlemail.com'],
    imapHost: 'imap.gmail.com',
    imapPort: 993,
    imapSecurity: 'tls',
    smtpHost: 'smtp.gmail.com',
    smtpPort: 465,
    smtpSecurity: 'tls',
  },
  {
    id: 'outlook',
    label: 'Outlook',
    domains: ['outlook.com', 'hotmail.com', 'live.com', 'msn.com'],
    imapHost: 'outlook.office365.com',
    imapPort: 993,
    imapSecurity: 'tls',
    smtpHost: 'smtp.office365.com',
    smtpPort: 587,
    smtpSecurity: 'starttls',
  },
  {
    id: 'icloud',
    label: 'iCloud',
    domains: ['icloud.com', 'me.com', 'mac.com'],
    imapHost: 'imap.mail.me.com',
    imapPort: 993,
    imapSecurity: 'tls',
    smtpHost: 'smtp.mail.me.com',
    smtpPort: 587,
    smtpSecurity: 'starttls',
  },
  {
    id: 'aliyun',
    label: '阿里云',
    domains: ['aliyun.com', 'alibaba-inc.com'],
    imapHost: 'imap.aliyun.com',
    imapPort: 993,
    imapSecurity: 'tls',
    smtpHost: 'smtp.aliyun.com',
    smtpPort: 465,
    smtpSecurity: 'tls',
  },
  {
    id: 'custom',
    label: '自定义',
    domains: [],
    imapHost: '',
    imapPort: 993,
    imapSecurity: 'tls',
    smtpHost: '',
    smtpPort: 465,
    smtpSecurity: 'tls',
  },
];

export function detectMailPreset(email: string): MailProviderPreset | null {
  const at = email.lastIndexOf('@');
  if (at < 0) return null;
  const domain = email.slice(at + 1).trim().toLowerCase();
  if (!domain) return null;
  return MAIL_PRESETS.find((p) => p.domains.includes(domain)) ?? null;
}

export function formatAttachmentSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatMailTime(tsSeconds: number, nowMs = Date.now()): string {
  if (!tsSeconds) return '';
  const date = new Date(tsSeconds * 1000);
  const now = new Date(nowMs);
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  if (sameDay) {
    return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
  }
  if (date.getFullYear() === now.getFullYear()) {
    return `${date.getMonth() + 1}/${date.getDate()}`;
  }
  return `${date.getFullYear()}/${date.getMonth() + 1}`;
}
