import { useCallback, useSyncExternalStore } from 'react';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import type { MailSecurity } from './mailPresets';

export const UNIFIED_ACCOUNT_ID = 'all';

export type MailAuthMode = 'password' | 'google_oauth';

export interface MailAccountPublic {
  id: string;
  configured: boolean;
  email: string;
  displayName: string;
  senderName: string;
  username: string;
  hasPassword: boolean;
  authMode: MailAuthMode;
  hasOAuth: boolean;
  imapHost: string;
  imapPort: number;
  imapSecurity: MailSecurity;
  smtpHost: string;
  smtpPort: number;
  smtpSecurity: MailSecurity;
  mailbox: string;
  notify: boolean;
  color: string;
  unread: number;
  realtime: boolean;
}

export interface SaveMailAccountInput {
  email: string;
  displayName: string;
  senderName: string;
  username: string;
  password: string;
  authMode?: MailAuthMode;
  imapHost: string;
  imapPort: number;
  imapSecurity: MailSecurity;
  smtpHost: string;
  smtpPort: number;
  smtpSecurity: MailSecurity;
  mailbox: string;
  notify: boolean;
}

export interface MailSummary {
  uid: number;
  accountId: string;
  accountLabel: string;
  accountColor: string;
  mailbox?: string;
  fromName: string;
  fromEmail: string;
  subject: string;
  snippet: string;
  dateTs: number;
  seen: boolean;
  flagged?: boolean;
  hasAttachments: boolean;
}

export interface MailFolder {
  name: string;
  displayName: string;
  role: 'inbox' | 'sent' | 'drafts' | 'junk' | 'trash' | 'archive' | 'custom' | string;
  selectable: boolean;
  unread: number | null;
}

export interface MailFolderSnapshot {
  accountId: string;
  mailbox: string;
  unread: number;
  messages: MailSummary[];
}

export interface MailAttachmentMeta {
  name: string;
  size: number;
  contentType: string;
}

export interface MailDetail {
  uid: number;
  accountId: string;
  mailbox?: string;
  fromName: string;
  fromEmail: string;
  to: string;
  subject: string;
  dateTs: number;
  seen: boolean;
  flagged?: boolean;
  messageId: string;
  textBody: string;
  htmlBody: string | null;
  attachments: MailAttachmentMeta[];
}

export interface MailInboxSnapshot {
  accountId: string;
  configured: boolean;
  email: string;
  unread: number;
  messages: MailSummary[];
  lastSyncTs: number;
  realtime: boolean;
  error: string | null;
}

export interface MailTestResult {
  imapOk: boolean;
  smtpOk: boolean;
  message: string;
}

export interface SendMailInput {
  to: string;
  subject: string;
  body: string;
  inReplyTo?: string | null;
}

const nowSec = () => Math.floor(Date.now() / 1000);

const ACCOUNT_COLORS = ['#2563eb', '#16a34a', '#d97706', '#9333ea', '#e11d48', '#0891b2'];

const SAMPLE_ACCOUNTS_INIT: MailAccountPublic[] = [
  {
    id: 'preview-qq',
    configured: true,
    email: 'demo@qq.com',
    displayName: '个人 QQ',
    senderName: '陈锦安',
    username: 'demo@qq.com',
    hasPassword: true,
    authMode: 'password',
    hasOAuth: false,
    imapHost: 'imap.qq.com',
    imapPort: 993,
    imapSecurity: 'tls',
    smtpHost: 'smtp.qq.com',
    smtpPort: 465,
    smtpSecurity: 'tls',
    mailbox: 'INBOX',
    notify: true,
    color: '#2563eb',
    unread: 1,
    realtime: true,
  },
  {
    id: 'preview-163',
    configured: true,
    email: 'work@163.com',
    displayName: '工作 163',
    senderName: 'Aura',
    username: 'work@163.com',
    hasPassword: true,
    authMode: 'password',
    hasOAuth: false,
    imapHost: 'imap.163.com',
    imapPort: 993,
    imapSecurity: 'tls',
    smtpHost: 'smtp.163.com',
    smtpPort: 465,
    smtpSecurity: 'tls',
    mailbox: 'INBOX',
    notify: true,
    color: '#16a34a',
    unread: 1,
    realtime: true,
  },
];

const SAMPLE_MESSAGES_INIT: MailSummary[] = [
  {
    uid: 105,
    accountId: 'preview-qq',
    accountLabel: '个人 QQ',
    accountColor: '#2563eb',
    mailbox: 'INBOX',
    fromName: 'Google',
    fromEmail: 'no-reply@accounts.google.com',
    subject: '安全提醒：新设备登录通知',
    snippet: '我们发现您的账号在 Windows 设备上有新的登录活动，请确认是否本人操作。',
    dateTs: nowSec() - 180,
    seen: false,
    flagged: true,
    hasAttachments: false,
  },
  {
    uid: 104,
    accountId: 'preview-qq',
    accountLabel: '个人 QQ',
    accountColor: '#2563eb',
    mailbox: 'INBOX',
    fromName: '林致远',
    fromEmail: 'zhiyuan@studio.cn',
    subject: 'Q4 设计评审会议纪要',
    snippet: '附件是今天的会议纪要和新版桌面卡片规范，请查收确认。',
    dateTs: nowSec() - 420,
    seen: false,
    flagged: false,
    hasAttachments: true,
  },
  {
    uid: 201,
    accountId: 'preview-163',
    accountLabel: '工作 163',
    accountColor: '#16a34a',
    mailbox: 'INBOX',
    fromName: 'GitHub',
    fromEmail: 'notifications@github.com',
    subject: '[AuraFolders] PR #48 merged',
    snippet: 'feat: real-time IMAP IDLE inbox widget merged into main.',
    dateTs: nowSec() - 3600 * 2,
    seen: false,
    flagged: false,
    hasAttachments: false,
  },
  {
    uid: 200,
    accountId: 'preview-163',
    accountLabel: '工作 163',
    accountColor: '#16a34a',
    mailbox: 'INBOX',
    fromName: '云服务账单',
    fromEmail: 'billing@cloud.example.com',
    subject: '12 月账单已生成',
    snippet: '您本月的服务器与对象存储费用已出账，点击查看明细。',
    dateTs: nowSec() - 3600 * 26,
    seen: true,
    flagged: false,
    hasAttachments: true,
  },
  {
    uid: 101,
    accountId: 'preview-qq',
    accountLabel: '个人 QQ',
    accountColor: '#2563eb',
    mailbox: 'INBOX',
    fromName: '陈小北',
    fromEmail: 'xiaobei@example.com',
    subject: '周末一起去爬山吗？',
    snippet: '看天气预报周六放晴，我们早上八点在北门集合怎么样。',
    dateTs: nowSec() - 3600 * 50,
    seen: true,
    flagged: true,
    hasAttachments: false,
  },
];

const SAMPLE_FOLDERS_INIT: MailFolder[] = [
  { name: 'INBOX', displayName: '收件箱', role: 'inbox', selectable: true, unread: 2 },
  { name: 'Sent Messages', displayName: '已发送', role: 'sent', selectable: true, unread: null },
  { name: 'Drafts', displayName: '草稿箱', role: 'drafts', selectable: true, unread: null },
  { name: 'Junk', displayName: '垃圾邮件', role: 'junk', selectable: true, unread: null },
  { name: 'Deleted Messages', displayName: '已删除', role: 'trash', selectable: true, unread: null },
  { name: 'Other Folders/订阅邮件', displayName: '订阅邮件', role: 'custom', selectable: true, unread: null },
];

const SAMPLE_DETAILS: Record<string, MailDetail> = {
  'preview-qq:105': {
    uid: 105,
    accountId: 'preview-qq',
    mailbox: 'INBOX',
    fromName: 'Google',
    fromEmail: 'no-reply@accounts.google.com',
    to: 'demo@qq.com',
    subject: '安全提醒：新设备登录通知',
    dateTs: nowSec() - 180,
    seen: true,
    flagged: true,
    messageId: '<msg-105@accounts.google.com>',
    textBody:
      '在 Windows 设备上有新的登录活动\n\n我们发现您的 Google 账号在一部 Windows 设备上有新的登录活动。如果这是您本人的操作，无需采取任何行动。\n\n查看活动\n<https://accounts.google.com/AccountChooser?\nEmail=demo@qq.com&continue=https://myaccount.google.com/alert/nt/1797694992777?\nrfn%3D325%26rfnc%3D1>\n\n您也可以访问以下网址查看安全性活动：\nhttps://myaccount.google.com/notifications',
    htmlBody:
      '<div style="font-family:Segoe UI,sans-serif;line-height:1.65;color:#1f2937"><h3 style="margin:0 0 8px">在 Windows 设备上有新的登录活动</h3><p>我们发现您的账号在一部 Windows 设备上有新的登录活动。</p><p><a href="https://myaccount.google.com/notifications" style="display:inline-block;padding:8px 16px;border-radius:999px;background:#2563eb;color:#fff;text-decoration:none">查看活动</a></p></div>',
    attachments: [],
  },
  'preview-qq:104': {
    uid: 104,
    accountId: 'preview-qq',
    mailbox: 'INBOX',
    fromName: '林致远',
    fromEmail: 'zhiyuan@studio.cn',
    to: 'demo@qq.com',
    subject: 'Q4 设计评审会议纪要',
    dateTs: nowSec() - 420,
    seen: true,
    flagged: false,
    messageId: '<msg-104@studio.cn>',
    textBody:
      '你好，\n\n附件是今天 Q4 设计评审会议的完整纪要与新版桌面小组件规范。\n\n重点待办：\n1. 完成多邮箱聚合收件箱 + 独立窗口配置\n2. 统一深浅模式卡片对比度\n3. 下周二前同步最终验收结果',
    htmlBody:
      '<div style="font-family:Segoe UI,sans-serif;line-height:1.6;color:#1f2937"><p>你好，</p><p>附件是今天 <b>Q4 设计评审会议</b> 的完整纪要与新版桌面小组件规范。</p><ul><li>完成多邮箱聚合收件箱 + 独立窗口配置</li><li>统一深浅模式卡片对比度</li><li>下周二前同步最终验收结果</li></ul></div>',
    attachments: [{ name: 'Q4-评审纪要.pdf', size: 482_304, contentType: 'application/pdf' }],
  },
  'preview-163:201': {
    uid: 201,
    accountId: 'preview-163',
    mailbox: 'INBOX',
    fromName: 'GitHub',
    fromEmail: 'notifications@github.com',
    to: 'work@163.com',
    subject: '[AuraFolders] PR #48 merged',
    dateTs: nowSec() - 3600 * 2,
    seen: true,
    flagged: false,
    messageId: '<msg-201@github.com>',
    textBody: 'Merged #48 into main: real-time IMAP IDLE inbox widget with DPAPI password storage.\n\nhttps://github.com/example/aurafolders/pull/48',
    htmlBody: null,
    attachments: [],
  },
};

let previewAccounts: MailAccountPublic[] = SAMPLE_ACCOUNTS_INIT.map((a) => ({ ...a }));
let previewMessages: MailSummary[] = SAMPLE_MESSAGES_INIT.map((m) => ({ ...m }));
let previewFolderMessages: Record<string, MailSummary[]> = {
  'preview-qq:Sent Messages': [
    {
      uid: 301,
      accountId: 'preview-qq',
      accountLabel: '个人 QQ',
      accountColor: '#2563eb',
      mailbox: 'Sent Messages',
      fromName: '我',
      fromEmail: 'demo@qq.com',
      subject: '回复：周五聚餐时间确认',
      snippet: '好的，那就定在周五晚上 7 点，老地方见！',
      dateTs: nowSec() - 3600 * 12,
      seen: true,
      flagged: false,
      hasAttachments: false,
    },
  ],
  'preview-qq:Drafts': [
    {
      uid: 401,
      accountId: 'preview-qq',
      accountLabel: '个人 QQ',
      accountColor: '#2563eb',
      mailbox: 'Drafts',
      fromName: '草稿',
      fromEmail: 'demo@qq.com',
      subject: '项目阶段总结（草稿）',
      snippet: '本周完成了桌面邮箱客户端与滚动条全局统一……',
      dateTs: nowSec() - 3600 * 5,
      seen: true,
      flagged: false,
      hasAttachments: false,
    },
  ],
  'preview-qq:Junk': [],
  'preview-qq:Deleted Messages': [
    {
      uid: 501,
      accountId: 'preview-qq',
      accountLabel: '个人 QQ',
      accountColor: '#2563eb',
      mailbox: 'Deleted Messages',
      fromName: '推广通知',
      fromEmail: 'promo@example.com',
      subject: '限时优惠活动',
      snippet: '点击了解详情。',
      dateTs: nowSec() - 3600 * 72,
      seen: true,
      flagged: false,
      hasAttachments: false,
    },
  ],
  'preview-qq:Other Folders/订阅邮件': [
    {
      uid: 601,
      accountId: 'preview-qq',
      accountLabel: '个人 QQ',
      accountColor: '#2563eb',
      mailbox: 'Other Folders/订阅邮件',
      fromName: 'Rust 周报',
      fromEmail: 'newsletter@rust-weekly.org',
      subject: 'This Week in Rust #620',
      snippet: '本周值得关注的 crate 与语言动态汇总。',
      dateTs: nowSec() - 3600 * 30,
      seen: false,
      flagged: false,
      hasAttachments: false,
    },
  ],
};

function buildPreviewSnapshot(accountId: string): MailInboxSnapshot {
  const id = accountId || UNIFIED_ACCOUNT_ID;
  if (id === UNIFIED_ACCOUNT_ID) {
    const msgs = [...previewMessages].sort((a, b) => b.dateTs - a.dateTs);
    return {
      accountId: UNIFIED_ACCOUNT_ID,
      configured: previewAccounts.length > 0,
      email:
        previewAccounts.length === 1
          ? previewAccounts[0].email
          : `全部收件箱 (${previewAccounts.length})`,
      unread: msgs.filter((m) => !m.seen).length,
      messages: msgs,
      lastSyncTs: nowSec(),
      realtime: previewAccounts.some((a) => a.realtime),
      error: null,
    };
  }
  const acc = previewAccounts.find((a) => a.id === id);
  const msgs = previewMessages.filter((m) => m.accountId === id).sort((a, b) => b.dateTs - a.dateTs);
  return {
    accountId: id,
    configured: !!acc,
    email: acc?.email ?? '',
    unread: msgs.filter((m) => !m.seen).length,
    messages: msgs,
    lastSyncTs: nowSec(),
    realtime: acc?.realtime ?? false,
    error: null,
  };
}

function recomputePreviewAccountUnreads() {
  previewAccounts = previewAccounts.map((acc) => ({
    ...acc,
    unread: previewMessages.filter((m) => m.accountId === acc.id && !m.seen).length,
  }));
}

export const exampleMailInbox: MailInboxSnapshot = buildPreviewSnapshot(UNIFIED_ACCOUNT_ID);

const snapshots = new Map<string, MailInboxSnapshot>();
const fallbackSnapshots = new Map<string, MailInboxSnapshot>();
const listeners = new Map<string, Set<() => void>>();
const fallbackTimers = new Map<string, number>();

let accountsCache: MailAccountPublic[] = isTauri() ? [] : [...previewAccounts];
const accountListeners = new Set<() => void>();
let eventBound = false;

function emptySnapshot(accountId: string): MailInboxSnapshot {
  return {
    accountId,
    configured: false,
    email: '',
    unread: 0,
    messages: [],
    lastSyncTs: 0,
    realtime: false,
    error: null,
  };
}

function getFallbackSnapshot(accountId: string): MailInboxSnapshot {
  let cached = fallbackSnapshots.get(accountId);
  if (!cached) {
    cached = isTauri() ? emptySnapshot(accountId) : buildPreviewSnapshot(accountId);
    fallbackSnapshots.set(accountId, cached);
  }
  return cached;
}

function notifyAccountListeners() {
  accountListeners.forEach((cb) => cb());
}

function notify(accountId: string) {
  listeners.get(accountId)?.forEach((cb) => cb());
}

function setSnapshot(snap: MailInboxSnapshot) {
  snapshots.set(snap.accountId, snap);
  notify(snap.accountId);
  if (isTauri()) {
    const existing = fallbackTimers.get(snap.accountId);
    if (snap.configured && !snap.realtime && !existing) {
      fallbackTimers.set(
        snap.accountId,
        window.setInterval(() => {
          void syncMailInbox(snap.accountId);
        }, 60_000),
      );
    } else if ((!snap.configured || snap.realtime) && existing) {
      window.clearInterval(existing);
      fallbackTimers.delete(snap.accountId);
    }
  }
}

function refreshPreviewAll() {
  recomputePreviewAccountUnreads();
  accountsCache = [...previewAccounts];
  notifyAccountListeners();
  for (const id of new Set([...listeners.keys(), ...snapshots.keys()])) {
    setSnapshot(buildPreviewSnapshot(id));
  }
}

function refreshAccountsFromTauri() {
  if (!isTauri()) return;
  void invoke<MailAccountPublic[]>('mail_list_accounts')
    .then((list) => {
      accountsCache = list;
      notifyAccountListeners();
    })
    .catch(() => {});
}

function ensureTauriListener() {
  if (!isTauri() || eventBound) return;
  eventBound = true;
  void listen<MailInboxSnapshot>('mail-updated', (event) => {
    if (event.payload?.accountId) {
      setSnapshot(event.payload);
      if (event.payload.accountId !== UNIFIED_ACCOUNT_ID) {
        refreshAccountsFromTauri();
      }
    }
  });
  void listen('mail-accounts-changed', () => {
    refreshAccountsFromTauri();
    for (const id of listeners.keys()) {
      void invoke<MailInboxSnapshot>('mail_get_cached_inbox', { accountId: id })
        .then(setSnapshot)
        .catch(() => {});
    }
  });
}

function subscribeInbox(rawId: string, cb: () => void) {
  const accountId = rawId || UNIFIED_ACCOUNT_ID;
  ensureTauriListener();
  let set = listeners.get(accountId);
  if (!set) {
    set = new Set();
    listeners.set(accountId, set);
  }
  const first = set.size === 0;
  set.add(cb);

  if (first) {
    if (isTauri()) {
      void invoke<MailInboxSnapshot>('mail_get_cached_inbox', { accountId })
        .then((snap) => {
          setSnapshot(snap);
          if (snap.configured && snap.lastSyncTs === 0) {
            void syncMailInbox(accountId);
          }
        })
        .catch(() => {});
    } else if (!snapshots.has(accountId)) {
      snapshots.set(accountId, buildPreviewSnapshot(accountId));
    }
  }

  return () => {
    set?.delete(cb);
    if (set && set.size === 0) {
      listeners.delete(accountId);
      const timer = fallbackTimers.get(accountId);
      if (timer) {
        window.clearInterval(timer);
        fallbackTimers.delete(accountId);
      }
    }
  };
}

function subscribeAccounts(cb: () => void) {
  ensureTauriListener();
  const first = accountListeners.size === 0;
  accountListeners.add(cb);
  if (first && isTauri()) {
    refreshAccountsFromTauri();
  }
  return () => {
    accountListeners.delete(cb);
  };
}

export function useMailInbox(rawAccountId?: string): MailInboxSnapshot {
  const accountId = rawAccountId || UNIFIED_ACCOUNT_ID;
  const sub = useCallback((cb: () => void) => subscribeInbox(accountId, cb), [accountId]);
  const getSnap = useCallback(
    () => snapshots.get(accountId) ?? getFallbackSnapshot(accountId),
    [accountId],
  );
  return useSyncExternalStore(sub, getSnap);
}

export function useMailAccounts(): MailAccountPublic[] {
  const getSnap = useCallback(() => accountsCache, []);
  return useSyncExternalStore(subscribeAccounts, getSnap);
}

export async function listMailAccounts(): Promise<MailAccountPublic[]> {
  if (isTauri()) {
    const list = await invoke<MailAccountPublic[]>('mail_list_accounts');
    accountsCache = list;
    notifyAccountListeners();
    return list;
  }
  return [...previewAccounts];
}

export async function getMailAccount(accountId: string): Promise<MailAccountPublic> {
  if (isTauri()) return invoke<MailAccountPublic>('mail_get_account', { accountId });
  return (
    previewAccounts.find((a) => a.id === accountId) ?? {
      id: '',
      configured: false,
      email: '',
      displayName: '',
      senderName: '',
      username: '',
      hasPassword: false,
      authMode: 'password',
      hasOAuth: false,
      imapHost: 'imap.qq.com',
      imapPort: 993,
      imapSecurity: 'tls',
      smtpHost: 'smtp.qq.com',
      smtpPort: 465,
      smtpSecurity: 'tls',
      mailbox: 'INBOX',
      notify: true,
      color: ACCOUNT_COLORS[0],
      unread: 0,
      realtime: false,
    }
  );
}

export async function saveMailAccount(
  accountId: string | null,
  input: SaveMailAccountInput,
): Promise<MailAccountPublic> {
  if (isTauri()) {
    const res = await invoke<MailAccountPublic>('mail_save_account', {
      accountId: accountId || null,
      input,
    });
    refreshAccountsFromTauri();
    return res;
  }
  const existingIdx = accountId ? previewAccounts.findIndex((a) => a.id === accountId) : -1;
  const existing = existingIdx >= 0 ? previewAccounts[existingIdx] : undefined;
  const hasPassword = input.password.length > 0 || !!existing?.hasPassword;
  const hasOAuth = !!existing?.hasOAuth;
  const authMode: MailAuthMode =
    input.authMode === 'google_oauth' && hasOAuth
      ? 'google_oauth'
      : input.authMode === 'password' || hasPassword
        ? 'password'
        : hasOAuth
          ? 'google_oauth'
          : 'password';
  const saved: MailAccountPublic = {
    id: existing ? existing.id : `preview-${Date.now()}`,
    configured: true,
    email: input.email,
    displayName: input.displayName,
    senderName: input.senderName ?? '',
    username: input.username,
    hasPassword,
    authMode,
    hasOAuth,
    imapHost: input.imapHost,
    imapPort: input.imapPort,
    imapSecurity: input.imapSecurity,
    smtpHost: input.smtpHost,
    smtpPort: input.smtpPort,
    smtpSecurity: input.smtpSecurity,
    mailbox: input.mailbox || 'INBOX',
    notify: input.notify,
    color: existing
      ? existing.color
      : ACCOUNT_COLORS[previewAccounts.length % ACCOUNT_COLORS.length],
    unread: existing ? existing.unread : 0,
    realtime: true,
  };
  if (existingIdx >= 0) previewAccounts[existingIdx] = saved;
  else previewAccounts = [...previewAccounts, saved];
  refreshPreviewAll();
  return saved;
}

export async function deleteMailAccount(accountId: string): Promise<void> {
  if (isTauri()) {
    await invoke('mail_delete_account', { accountId });
    refreshAccountsFromTauri();
    return;
  }
  previewAccounts = previewAccounts.filter((a) => a.id !== accountId);
  previewMessages = previewMessages.filter((m) => m.accountId !== accountId);
  refreshPreviewAll();
}

export async function testMailAccount(
  accountId: string | null,
  input: SaveMailAccountInput,
): Promise<MailTestResult> {
  if (isTauri()) {
    return invoke<MailTestResult>('mail_test_account', {
      accountId: accountId || null,
      input,
    });
  }
  await new Promise((r) => setTimeout(r, 220));
  return { imapOk: true, smtpOk: true, message: 'IMAP 正常 · SMTP 正常' };
}

export async function syncMailInbox(rawAccountId?: string): Promise<MailInboxSnapshot> {
  const accountId = rawAccountId || UNIFIED_ACCOUNT_ID;
  if (isTauri()) {
    try {
      const snap = await invoke<MailInboxSnapshot>('mail_sync_inbox', { accountId });
      setSnapshot(snap);
      return snap;
    } catch (e) {
      const prev = snapshots.get(accountId) ?? emptySnapshot(accountId);
      const next = { ...prev, error: String(e) };
      setSnapshot(next);
      return next;
    }
  }
  const snap = buildPreviewSnapshot(accountId);
  refreshPreviewAll();
  return snap;
}

export async function listMailFolders(accountId: string, force = false): Promise<MailFolder[]> {
  if (isTauri()) {
    return invoke<MailFolder[]>('mail_list_folders', { accountId, force });
  }
  const unread = previewMessages.filter((m) => m.accountId === accountId && !m.seen).length;
  return SAMPLE_FOLDERS_INIT.map((f) => ({
    ...f,
    unread: f.role === 'inbox' ? unread : null,
  }));
}

export async function fetchMailFolder(
  accountId: string,
  mailbox: string,
): Promise<MailFolderSnapshot> {
  if (isTauri()) {
    return invoke<MailFolderSnapshot>('mail_fetch_folder', { accountId, mailbox });
  }
  if (!mailbox || mailbox.toUpperCase() === 'INBOX') {
    const snap = buildPreviewSnapshot(accountId);
    return { accountId, mailbox: 'INBOX', unread: snap.unread, messages: snap.messages };
  }
  const key = `${accountId}:${mailbox}`;
  const msgs = (previewFolderMessages[key] ?? []).slice().sort((a, b) => b.dateTs - a.dateTs);
  return {
    accountId,
    mailbox,
    unread: msgs.filter((m) => !m.seen).length,
    messages: msgs,
  };
}

export async function readMailMessage(
  accountId: string,
  uid: number,
  mailbox?: string,
): Promise<MailDetail> {
  if (isTauri()) {
    return invoke<MailDetail>('mail_read_message', {
      accountId,
      uid,
      mailbox: mailbox || null,
    });
  }
  const isInbox = !mailbox || mailbox.toUpperCase() === 'INBOX';
  if (isInbox) {
    previewMessages = previewMessages.map((m) =>
      m.accountId === accountId && m.uid === uid ? { ...m, seen: true } : m,
    );
    refreshPreviewAll();
  } else {
    const key = `${accountId}:${mailbox}`;
    previewFolderMessages[key] = (previewFolderMessages[key] ?? []).map((m) =>
      m.uid === uid ? { ...m, seen: true } : m,
    );
  }
  const pool = isInbox
    ? previewMessages
    : previewFolderMessages[`${accountId}:${mailbox}`] ?? [];
  const summary = pool.find((m) => m.accountId === accountId && m.uid === uid);
  const key = `${accountId}:${uid}`;
  const detail = SAMPLE_DETAILS[key];
  if (detail) {
    return {
      ...detail,
      seen: true,
      flagged: summary?.flagged ?? detail.flagged ?? false,
      mailbox: mailbox || 'INBOX',
    };
  }
  return {
    uid,
    accountId,
    mailbox: mailbox || 'INBOX',
    fromName: summary?.fromName ?? '未知',
    fromEmail: summary?.fromEmail ?? '',
    to: previewAccounts.find((a) => a.id === accountId)?.email ?? '',
    subject: summary?.subject ?? '(无主题)',
    dateTs: summary?.dateTs ?? nowSec(),
    seen: true,
    flagged: summary?.flagged ?? false,
    messageId: `<msg-${uid}@preview>`,
    textBody: summary?.snippet ?? '',
    htmlBody: null,
    attachments: [],
  };
}

function mutateInboxCaches(
  accountId: string,
  updater: (snap: MailInboxSnapshot) => MailInboxSnapshot,
): () => void {
  const prevAccSnap = snapshots.get(accountId);
  const prevUnifiedSnap = snapshots.get(UNIFIED_ACCOUNT_ID);
  const prevAccounts = accountsCache;

  if (prevAccSnap) {
    const nextAccSnap = updater(prevAccSnap);
    snapshots.set(accountId, nextAccSnap);
    notify(accountId);
    accountsCache = accountsCache.map((a) =>
      a.id === accountId ? { ...a, unread: nextAccSnap.unread } : a,
    );
    notifyAccountListeners();
  }
  if (prevUnifiedSnap) {
    const nextUnifiedSnap = updater(prevUnifiedSnap);
    snapshots.set(UNIFIED_ACCOUNT_ID, nextUnifiedSnap);
    notify(UNIFIED_ACCOUNT_ID);
  }

  return () => {
    if (prevAccSnap) {
      snapshots.set(accountId, prevAccSnap);
      notify(accountId);
    }
    if (prevUnifiedSnap) {
      snapshots.set(UNIFIED_ACCOUNT_ID, prevUnifiedSnap);
      notify(UNIFIED_ACCOUNT_ID);
    }
    accountsCache = prevAccounts;
    notifyAccountListeners();
  };
}

export async function markMailSeen(
  accountId: string,
  uid: number,
  seen: boolean,
  mailbox?: string,
): Promise<MailInboxSnapshot> {
  const isInbox = !mailbox || mailbox.toUpperCase() === 'INBOX';
  if (isTauri()) {
    const rollback = isInbox
      ? mutateInboxCaches(accountId, (snap) => {
          let delta = 0;
          const messages = snap.messages.map((m) => {
            if (m.accountId === accountId && m.uid === uid && m.seen !== seen) {
              delta = seen ? -1 : 1;
              return { ...m, seen };
            }
            return m;
          });
          if (delta === 0) return snap;
          return { ...snap, messages, unread: Math.max(0, snap.unread + delta) };
        })
      : null;
    try {
      const snap = await invoke<MailInboxSnapshot>('mail_mark_seen', {
        accountId,
        uid,
        seen,
        mailbox: mailbox || null,
      });
      setSnapshot(snap);
      return snap;
    } catch (e) {
      rollback?.();
      throw e;
    }
  }
  if (isInbox) {
    previewMessages = previewMessages.map((m) =>
      m.accountId === accountId && m.uid === uid ? { ...m, seen } : m,
    );
    refreshPreviewAll();
  } else {
    const key = `${accountId}:${mailbox}`;
    previewFolderMessages[key] = (previewFolderMessages[key] ?? []).map((m) =>
      m.uid === uid ? { ...m, seen } : m,
    );
  }
  return buildPreviewSnapshot(accountId);
}

export async function toggleMailFlag(
  accountId: string,
  uid: number,
  flagged: boolean,
  mailbox?: string,
): Promise<boolean> {
  const isInbox = !mailbox || mailbox.toUpperCase() === 'INBOX';
  if (isTauri()) {
    const rollback = isInbox
      ? mutateInboxCaches(accountId, (snap) => ({
          ...snap,
          messages: snap.messages.map((m) =>
            m.accountId === accountId && m.uid === uid ? { ...m, flagged } : m,
          ),
        }))
      : null;
    try {
      return await invoke<boolean>('mail_toggle_flag', {
        accountId,
        uid,
        flagged,
        mailbox: mailbox || null,
      });
    } catch (e) {
      rollback?.();
      throw e;
    }
  }
  if (isInbox) {
    previewMessages = previewMessages.map((m) =>
      m.accountId === accountId && m.uid === uid ? { ...m, flagged } : m,
    );
    refreshPreviewAll();
  } else {
    const key = `${accountId}:${mailbox}`;
    previewFolderMessages[key] = (previewFolderMessages[key] ?? []).map((m) =>
      m.uid === uid ? { ...m, flagged } : m,
    );
  }
  return flagged;
}

function previewResolveFolder(target: string): string {
  if (target === 'inbox') return 'INBOX';
  if (target === 'trash') return 'Deleted Messages';
  if (target === 'junk') return 'Junk';
  if (target === 'archive') return 'Archive';
  return target;
}

export async function moveMailMessage(
  accountId: string,
  uid: number,
  fromMailbox: string,
  target: string,
): Promise<MailInboxSnapshot> {
  const srcIsInbox = !fromMailbox || fromMailbox.toUpperCase() === 'INBOX';
  if (isTauri()) {
    const rollback = srcIsInbox
      ? mutateInboxCaches(accountId, (snap) => {
          let removedUnseen = false;
          const messages = snap.messages.filter((m) => {
            if (m.accountId === accountId && m.uid === uid) {
              if (!m.seen) removedUnseen = true;
              return false;
            }
            return true;
          });
          return {
            ...snap,
            messages,
            unread: removedUnseen ? Math.max(0, snap.unread - 1) : snap.unread,
          };
        })
      : null;
    try {
      const snap = await invoke<MailInboxSnapshot>('mail_move_message', {
        accountId,
        uid,
        fromMailbox,
        target,
      });
      setSnapshot(snap);
      return snap;
    } catch (e) {
      rollback?.();
      throw e;
    }
  }
  const destMb = previewResolveFolder(target);
  const destIsInbox = destMb.toUpperCase() === 'INBOX';
  let moving: MailSummary | undefined;
  if (srcIsInbox) {
    moving = previewMessages.find((m) => m.accountId === accountId && m.uid === uid);
    previewMessages = previewMessages.filter((m) => !(m.accountId === accountId && m.uid === uid));
  } else {
    const srcKey = `${accountId}:${fromMailbox}`;
    const list = previewFolderMessages[srcKey] ?? [];
    moving = list.find((m) => m.uid === uid);
    previewFolderMessages[srcKey] = list.filter((m) => m.uid !== uid);
  }
  if (moving) {
    const updated = { ...moving, mailbox: destMb };
    if (destIsInbox) {
      previewMessages = [updated, ...previewMessages];
    } else {
      const destKey = `${accountId}:${destMb}`;
      previewFolderMessages[destKey] = [updated, ...(previewFolderMessages[destKey] ?? [])];
    }
  }
  refreshPreviewAll();
  return buildPreviewSnapshot(accountId);
}

export async function deleteMailPermanent(
  accountId: string,
  uid: number,
  mailbox: string,
): Promise<MailInboxSnapshot> {
  const isInbox = !mailbox || mailbox.toUpperCase() === 'INBOX';
  if (isTauri()) {
    const rollback = isInbox
      ? mutateInboxCaches(accountId, (snap) => {
          let removedUnseen = false;
          const messages = snap.messages.filter((m) => {
            if (m.accountId === accountId && m.uid === uid) {
              if (!m.seen) removedUnseen = true;
              return false;
            }
            return true;
          });
          return {
            ...snap,
            messages,
            unread: removedUnseen ? Math.max(0, snap.unread - 1) : snap.unread,
          };
        })
      : null;
    try {
      const snap = await invoke<MailInboxSnapshot>('mail_delete_permanent', {
        accountId,
        uid,
        mailbox,
      });
      setSnapshot(snap);
      return snap;
    } catch (e) {
      rollback?.();
      throw e;
    }
  }
  if (isInbox) {
    previewMessages = previewMessages.filter((m) => !(m.accountId === accountId && m.uid === uid));
  } else {
    const key = `${accountId}:${mailbox}`;
    previewFolderMessages[key] = (previewFolderMessages[key] ?? []).filter((m) => m.uid !== uid);
  }
  refreshPreviewAll();
  return buildPreviewSnapshot(accountId);
}

export async function openMailExternalUrl(url: string): Promise<void> {
  const safe = url.trim();
  if (!/^(https?:\/\/|mailto:)/i.test(safe)) return;
  if (isTauri()) {
    await invoke('mail_open_external_url', { url: safe });
    return;
  }
  window.open(safe, '_blank', 'noopener,noreferrer');
}

export async function sendMailMessage(accountId: string, input: SendMailInput): Promise<void> {
  if (isTauri()) {
    await invoke('mail_send_message', { accountId, input });
    return;
  }
  await new Promise((r) => setTimeout(r, 220));
}

export async function testMailNotification(): Promise<void> {
  if (isTauri()) {
    await invoke('mail_test_notification');
  }
}

export async function openMailWindow(opts: {
  mode: 'inbox' | 'setup' | 'read' | 'compose';
  accountId?: string;
  uid?: number;
}): Promise<boolean> {
  if (!isTauri()) return false;
  await invoke('mail_open_window', {
    mode: opts.mode,
    accountId: opts.accountId || null,
    uid: opts.uid ?? null,
  });
  return true;
}
