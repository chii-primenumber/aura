import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { isTauri } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import {
  AlertCircle,
  Archive,
  ArrowLeft,
  Bell,
  Check,
  CheckCircle2,
  ChevronRight,
  Copy,
  Eye,
  EyeOff,
  FileEdit,
  Folder,
  Inbox,
  Mail,
  MailOpen,
  Minus,
  Paperclip,
  Plus,
  RefreshCw,
  Reply,
  RotateCcw,
  Search,
  Send,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Square,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import { ScrollArea } from './components/ScrollArea';
import { TooltipProvider } from './components/TooltipProvider';
import { SharedPill } from './motion/primitives';
import {
  applyMd3Scheme,
  DEFAULT_MD3_SEED,
  extractWallpaperSeed,
} from './utils/md3Theme';
import {
  MAIL_PRESETS,
  detectMailPreset,
  formatAttachmentSize,
  formatMailTime,
  type MailSecurity,
} from './widgets/mailPresets';
import {
  getDefaultMailView,
  parseMailPlainText,
  setDefaultMailView,
  type MailViewMode,
} from './widgets/mailLinks';
import {
  deleteMailAccount,
  deleteMailPermanent,
  fetchMailFolder,
  listMailAccounts,
  listMailFolders,
  markMailSeen,
  moveMailMessage,
  openMailExternalUrl,
  readMailMessage,
  saveMailAccount,
  sendMailMessage,
  syncMailInbox,
  testMailAccount,
  testMailNotification,
  toggleMailFlag,
  UNIFIED_ACCOUNT_ID,
  useMailAccounts,
  useMailInbox,
  type MailAccountPublic,
  type MailAuthMode,
  type MailDetail,
  type MailFolder,
  type MailSummary,
  type MailTestResult,
  type SaveMailAccountInput,
} from './widgets/mailStore';

type AppView = 'mail' | 'settings';
type RightMode = 'read' | 'compose';
type FilterMode = 'all' | 'unread' | 'flagged';

interface ActiveSelection {
  kind: 'unified' | 'folder';
  accountId: string;
  mailbox: string;
  role: string;
  label: string;
}

const EMPTY_FORM: SaveMailAccountInput = {
  email: '',
  displayName: '',
  senderName: '',
  username: '',
  password: '',
  authMode: 'password',
  imapHost: 'imap.qq.com',
  imapPort: 993,
  imapSecurity: 'tls',
  smtpHost: 'smtp.qq.com',
  smtpPort: 465,
  smtpSecurity: 'tls',
  mailbox: 'INBOX',
  notify: true,
};

function readInitialRoute(): {
  mode: string;
  accountId: string | null;
  uid?: number;
} {
  const params = new URLSearchParams(window.location.search);
  const mode = params.get('mode') || 'inbox';
  const accountId = params.get('accountId');
  const rawUid = params.get('uid');
  const uid = rawUid != null && !Number.isNaN(Number(rawUid)) ? Number(rawUid) : undefined;
  return { mode, accountId: accountId || null, uid };
}

function folderIcon(role: string, size = 14) {
  switch (role) {
    case 'inbox':
      return <Inbox size={size} />;
    case 'sent':
      return <Send size={size} />;
    case 'drafts':
      return <FileEdit size={size} />;
    case 'junk':
      return <ShieldAlert size={size} />;
    case 'trash':
      return <Trash2 size={size} />;
    case 'archive':
      return <Archive size={size} />;
    default:
      return <Folder size={size} />;
  }
}

function accountTitle(acc: MailAccountPublic): string {
  return acc.displayName?.trim() || acc.email.split('@')[0] || acc.email;
}

function buildSafeHtmlDoc(html: string): string {
  return `<!doctype html><html><head><meta charset="utf-8"><style>
    :root { color-scheme: light; }
    body { margin: 0; padding: 14px 16px; font-family: "Segoe UI Variable Text", "Segoe UI", "Microsoft YaHei UI", sans-serif; font-size: 13.5px; line-height: 1.65; color: #1f2937; overflow-wrap: anywhere; background: #fff; }
    img { max-width: 100%; height: auto; }
    pre { white-space: pre-wrap; overflow-wrap: anywhere; }
    a { color: #2563eb; }
    blockquote { margin: 8px 0; padding-left: 12px; border-left: 3px solid #cbd5e1; color: #475569; }
  </style></head><body>${html}</body></html>`;
}

export type MailRoute = ReturnType<typeof readInitialRoute>;
interface EmbeddedMail {
  route: MailRoute;
  close: () => void;
  guard: React.RefObject<(() => boolean) | null>;
  dark: boolean;
  zoom: number;
}

export function MailWindowApp({ embedded }: { embedded?: EmbeddedMail }) {
  const standalone = !embedded;
  const [discard, setDiscard] = useState(false);
  const allowed = useRef(false);
  const accounts = useMailAccounts();
  const unifiedInbox = useMailInbox(UNIFIED_ACCOUNT_ID);
  const [initial] = useState(() => embedded?.route ?? readInitialRoute());

  const [view, setView] = useState<AppView>(initial.mode === 'setup' ? 'settings' : 'mail');
  const [rightMode, setRightMode] = useState<RightMode>(
    initial.mode === 'compose' ? 'compose' : 'read',
  );
  const [defaultViewPref, setDefaultViewPref] = useState<MailViewMode>(() => getDefaultMailView());

  // Navigation & folder state
  const [selection, setSelection] = useState<ActiveSelection>(() => {
    if (initial.accountId && initial.accountId !== UNIFIED_ACCOUNT_ID) {
      return {
        kind: 'folder',
        accountId: initial.accountId,
        mailbox: 'INBOX',
        role: 'inbox',
        label: '收件箱',
      };
    }
    return {
      kind: 'unified',
      accountId: UNIFIED_ACCOUNT_ID,
      mailbox: 'INBOX',
      role: 'inbox',
      label: '全部收件箱',
    };
  });
  const [expandedAccounts, setExpandedAccounts] = useState<Record<string, boolean>>({});
  const [foldersByAccount, setFoldersByAccount] = useState<Record<string, MailFolder[]>>({});
  const [folderMessages, setFolderMessages] = useState<MailSummary[]>([]);
  const [loadingList, setLoadingList] = useState(false);

  // List filters
  const [searchQuery, setSearchQuery] = useState('');
  const [filterMode, setFilterMode] = useState<FilterMode>('all');

  // Reading pane state
  const [selectedMsgKey, setSelectedMsgKey] = useState<{
    accountId: string;
    uid: number;
    mailbox: string;
  } | null>(
    initial.mode === 'read' &&
      initial.accountId &&
      initial.accountId !== UNIFIED_ACCOUNT_ID &&
      initial.uid != null
      ? { accountId: initial.accountId, uid: initial.uid, mailbox: 'INBOX' }
      : null,
  );
  const [detail, setDetail] = useState<MailDetail | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [readFormat, setReadFormat] = useState<MailViewMode>(() => getDefaultMailView());
  const [confirmPermanent, setConfirmPermanent] = useState<string | null>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const [iframeHeight, setIframeHeight] = useState(180);

  // Compose state
  const [sendAccountId, setSendAccountId] = useState<string>(
    initial.accountId && initial.accountId !== UNIFIED_ACCOUNT_ID ? initial.accountId : '',
  );
  const [to, setTo] = useState('');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [inReplyTo, setInReplyTo] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [composeError, setComposeError] = useState<string | null>(null);

  // Settings form state
  const [editingId, setEditingId] = useState<string | null>(
    initial.accountId && initial.accountId !== UNIFIED_ACCOUNT_ID ? initial.accountId : null,
  );
  const [isAddingNew, setIsAddingNew] = useState<boolean>(
    !initial.accountId || initial.accountId === UNIFIED_ACCOUNT_ID,
  );
  const [form, setForm] = useState<SaveMailAccountInput>(EMPTY_FORM);
  const [presetId, setPresetId] = useState<string>('qq');
  const [hasExistingPassword, setHasExistingPassword] = useState(false);
  const [hasExistingOAuth, setHasExistingOAuth] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<MailTestResult | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [formNotice, setFormNotice] = useState<string | null>(null);

  // Window state & snackbar
  const [maximized, setMaximized] = useState(false);
  const [winSize, setWinSize] = useState(() => ({
    w: window.innerWidth || 1040,
    h: window.innerHeight || 680,
  }));
  const [snackbar, setSnackbar] = useState<string | null>(null);
  const snackTimerRef = useRef<number>(0);
  const hydratedKeyRef = useRef<string>('');

  const showToast = useCallback((msg: string) => {
    setSnackbar(msg);
    if (snackTimerRef.current) window.clearTimeout(snackTimerRef.current);
    snackTimerRef.current = window.setTimeout(() => setSnackbar(null), 2600);
  }, []);

  // Sync MD3 palette and dark/light tone with Aura wallpaper/settings
  const syncTheme = useCallback(() => {
    void Promise.all([window.aura.getWallpaper(), window.aura.getState()])
      .then(async ([wp, state]) => {
        const isDark =
          state.settings.glassTheme === 'dark' ||
          (state.settings.glassTheme === 'auto' && wp.isDark);
        document.documentElement.dataset.mdTone = isDark ? 'dark' : 'light';
        const seed = await extractWallpaperSeed(wp.url);
        applyMd3Scheme(document.documentElement, seed, isDark);
      })
      .catch(() => {
        document.documentElement.dataset.mdTone = 'light';
        applyMd3Scheme(document.documentElement, DEFAULT_MD3_SEED, false);
      });
  }, []);

  useEffect(() => {
    if (!standalone) return;
    syncTheme();
    if (!isTauri()) return;
    const unsubs: Array<() => void> = [];
    void getCurrentWindow()
      .isMaximized()
      .then(setMaximized)
      .catch(() => {});
    void getCurrentWindow()
      .onResized(() => {
        void getCurrentWindow()
          .isMaximized()
          .then(setMaximized)
          .catch(() => {});
      })
      .then((fn) => unsubs.push(fn));
    void listen('state-updated', () => syncTheme()).then((fn) => unsubs.push(fn));
    void listen('wallpaper-updated', () => syncTheme()).then((fn) => unsubs.push(fn));
    return () => {
      unsubs.forEach((fn) => fn());
    };
  }, [syncTheme, standalone]);

  // Listen to navigation requests when desktop widget re-invokes openMailWindow
  useEffect(() => {
    if (!standalone || !isTauri()) return;
    let unlisten: (() => void) | undefined;
    void listen<{ mode?: string; accountId?: string | null; uid?: number | null }>(
      'mail-window-navigate',
      (event) => {
        const { mode: nextMode, accountId, uid } = event.payload ?? {};
        if (nextMode === 'setup') {
          setView('settings');
          if (accountId && accountId !== UNIFIED_ACCOUNT_ID) {
            setEditingId(accountId);
            setIsAddingNew(false);
          }
          return;
        }
        setView('mail');
        if (nextMode === 'compose') {
          setRightMode('compose');
          if (accountId && accountId !== UNIFIED_ACCOUNT_ID) setSendAccountId(accountId);
          setTo('');
          setSubject('');
          setBody('');
          setInReplyTo(null);
          return;
        }
        if (accountId && accountId !== UNIFIED_ACCOUNT_ID) {
          setSelection({
            kind: 'folder',
            accountId,
            mailbox: 'INBOX',
            role: 'inbox',
            label: '收件箱',
          });
          setExpandedAccounts((prev) => ({ ...prev, [accountId]: true }));
        } else {
          setSelection({
            kind: 'unified',
            accountId: UNIFIED_ACCOUNT_ID,
            mailbox: 'INBOX',
            role: 'inbox',
            label: '全部收件箱',
          });
        }
        if (nextMode === 'read' && accountId && accountId !== UNIFIED_ACCOUNT_ID && uid != null) {
          setRightMode('read');
          setSelectedMsgKey({ accountId, uid, mailbox: 'INBOX' });
        }
      },
    ).then((fn) => {
      unlisten = fn;
    });
    return () => {
      unlisten?.();
    };
  }, [standalone]);

  // Load accounts and ensure at least one account or switch to settings
  useEffect(() => {
    void listMailAccounts().then((list) => {
      if (list.length === 0) {
        setView('settings');
        setIsAddingNew(true);
        return;
      }
      if (!sendAccountId) setSendAccountId(list[0].id);
      if (initial.accountId && initial.accountId !== UNIFIED_ACCOUNT_ID) {
        setExpandedAccounts((prev) => ({ ...prev, [initial.accountId!]: true }));
      } else if (list.length === 1) {
        setExpandedAccounts((prev) => ({ ...prev, [list[0].id]: true }));
        if (selection.kind === 'unified') {
          setSelection({
            kind: 'folder',
            accountId: list[0].id,
            mailbox: list[0].mailbox || 'INBOX',
            role: 'inbox',
            label: '收件箱',
          });
        }
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Ensure folders are fetched for expanded accounts
  const loadAccountFolders = useCallback(async (accountId: string, force = false) => {
    if (!accountId || accountId === UNIFIED_ACCOUNT_ID) return;
    try {
      const list = await listMailFolders(accountId, force);
      setFoldersByAccount((prev) => ({ ...prev, [accountId]: list }));
    } catch {
      // Keep fallback INBOX silently; errors appear when fetching messages
    }
  }, []);

  useEffect(() => {
    Object.entries(expandedAccounts).forEach(([accId, isOpen]) => {
      if (isOpen && !foldersByAccount[accId]) {
        void loadAccountFolders(accId);
      }
    });
  }, [expandedAccounts, foldersByAccount, loadAccountFolders]);

  // Keep selected folder list synced
  const loadFolderList = useCallback(
    async (sel: ActiveSelection) => {
      if (sel.kind === 'unified') {
        setLoadingList(true);
        try {
          await syncMailInbox(UNIFIED_ACCOUNT_ID);
        } finally {
          setLoadingList(false);
        }
        return;
      }
      setLoadingList(true);
      try {
        const snap = await fetchMailFolder(sel.accountId, sel.mailbox);
        setFolderMessages(snap.messages);
      } catch (e) {
        showToast(String(e));
      } finally {
        setLoadingList(false);
      }
    },
    [showToast],
  );

  useEffect(() => {
    if (view !== 'mail' || accounts.length === 0) return;
    if (selection.kind === 'folder') {
      const isInbox =
        selection.role === 'inbox' || selection.mailbox.toUpperCase() === 'INBOX';
      if (isInbox) {
        // Still refresh non-cached folders immediately; inbox gets live updates from unifiedInbox
        setFolderMessages(
          unifiedInbox.messages.filter((m) => m.accountId === selection.accountId),
        );
      } else {
        void loadFolderList(selection);
      }
    }
  }, [view, selection, accounts.length, loadFolderList, unifiedInbox.messages]);

  // Derived message list
  const rawMessages = useMemo(() => {
    if (selection.kind === 'unified') {
      return unifiedInbox.messages;
    }
    const isInbox = selection.role === 'inbox' || selection.mailbox.toUpperCase() === 'INBOX';
    if (isInbox) {
      return unifiedInbox.messages.filter((m) => m.accountId === selection.accountId);
    }
    return folderMessages;
  }, [selection, unifiedInbox.messages, folderMessages]);

  const filteredMessages = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return rawMessages.filter((m) => {
      if (filterMode === 'unread' && m.seen) return false;
      if (filterMode === 'flagged' && !m.flagged) return false;
      if (!q) return true;
      return (
        m.subject.toLowerCase().includes(q) ||
        m.fromName.toLowerCase().includes(q) ||
        m.fromEmail.toLowerCase().includes(q) ||
        m.snippet.toLowerCase().includes(q)
      );
    });
  }, [rawMessages, searchQuery, filterMode]);

  // Load selected email detail
  useEffect(() => {
    if (!selectedMsgKey || view !== 'mail') return;
    let alive = true;
    setLoadingDetail(true);
    setConfirmPermanent(null);
    void readMailMessage(
      selectedMsgKey.accountId,
      selectedMsgKey.uid,
      selectedMsgKey.mailbox,
    )
      .then((res) => {
        if (!alive) return;
        setDetail(res);
        setReadFormat(res.htmlBody && defaultViewPref === 'html' ? 'html' : 'text');
        setIframeHeight(180);
      })
      .catch((e) => {
        if (alive) showToast(String(e));
      })
      .finally(() => {
        if (alive) setLoadingDetail(false);
      });
    return () => {
      alive = false;
    };
  }, [selectedMsgKey, view, defaultViewPref, showToast]);

  useEffect(() => {
    const onWinResize = () => setWinSize({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener('resize', onWinResize);
    return () => window.removeEventListener('resize', onWinResize);
  }, []);

  // Populate settings form only when view/account selection changes (never reset on background sync)
  useEffect(() => {
    if (view !== 'settings') {
      hydratedKeyRef.current = '';
      return;
    }
    const key = isAddingNew || !editingId ? 'new' : editingId;
    if (hydratedKeyRef.current === key) return;
    setFormError(null);
    setFormNotice(null);
    setTestResult(null);
    setShowPassword(false);
    if (isAddingNew || !editingId) {
      setForm(EMPTY_FORM);
      setPresetId('qq');
      setHasExistingPassword(false);
      setHasExistingOAuth(false);
      hydratedKeyRef.current = 'new';
      return;
    }
    const acc = accounts.find((a) => a.id === editingId);
    if (!acc) return;
    setForm({
      email: acc.email,
      displayName: acc.displayName,
      senderName: acc.senderName ?? '',
      username: acc.username,
      password: '',
      authMode: acc.authMode ?? 'password',
      imapHost: acc.imapHost,
      imapPort: acc.imapPort,
      imapSecurity: acc.imapSecurity,
      smtpHost: acc.smtpHost,
      smtpPort: acc.smtpPort,
      smtpSecurity: acc.smtpSecurity,
      mailbox: acc.mailbox || 'INBOX',
      notify: acc.notify,
    });
    setHasExistingPassword(acc.hasPassword);
    setHasExistingOAuth(!!acc.hasOAuth);
    setPresetId(detectMailPreset(acc.email)?.id ?? 'custom');
    hydratedKeyRef.current = key;
  }, [view, editingId, isAddingNew, accounts]);

  // Actions
  const handleSelectUnified = () => {
    setView('mail');
    setSelection({
      kind: 'unified',
      accountId: UNIFIED_ACCOUNT_ID,
      mailbox: 'INBOX',
      role: 'inbox',
      label: '全部收件箱',
    });
  };

  const handleSelectAccountFolder = (acc: MailAccountPublic, folder: MailFolder) => {
    setView('mail');
    setExpandedAccounts((prev) => ({ ...prev, [acc.id]: true }));
    setSelection({
      kind: 'folder',
      accountId: acc.id,
      mailbox: folder.name,
      role: folder.role,
      label: `${accountTitle(acc)} · ${folder.displayName}`,
    });
  };

  const handleToggleAccountExpand = (accId: string) => {
    setExpandedAccounts((prev) => ({ ...prev, [accId]: !prev[accId] }));
  };

  const handleToggleSeen = async (msg: { accountId: string; uid: number; seen: boolean; mailbox?: string }) => {
    const mb = msg.mailbox || selection.mailbox || 'INBOX';
    const prevSeen = msg.seen;
    const next = !prevSeen;
    setFolderMessages((prev) =>
      prev.map((m) => (m.accountId === msg.accountId && m.uid === msg.uid ? { ...m, seen: next } : m)),
    );
    if (detail && detail.accountId === msg.accountId && detail.uid === msg.uid) {
      setDetail({ ...detail, seen: next });
    }
    showToast(next ? '已标为已读' : '已标为未读');
    try {
      await markMailSeen(msg.accountId, msg.uid, next, mb);
    } catch (e) {
      setFolderMessages((prev) =>
        prev.map((m) => (m.accountId === msg.accountId && m.uid === msg.uid ? { ...m, seen: prevSeen } : m)),
      );
      setDetail((prev) =>
        prev && prev.accountId === msg.accountId && prev.uid === msg.uid
          ? { ...prev, seen: prevSeen }
          : prev,
      );
      showToast(String(e));
    }
  };

  const handleToggleFlag = async (msg: { accountId: string; uid: number; flagged?: boolean; mailbox?: string }) => {
    const mb = msg.mailbox || selection.mailbox || 'INBOX';
    const prevFlagged = !!msg.flagged;
    const next = !prevFlagged;
    setFolderMessages((prev) =>
      prev.map((m) => (m.accountId === msg.accountId && m.uid === msg.uid ? { ...m, flagged: next } : m)),
    );
    if (detail && detail.accountId === msg.accountId && detail.uid === msg.uid) {
      setDetail({ ...detail, flagged: next });
    }
    showToast(next ? '已加星标' : '已取消星标');
    try {
      await toggleMailFlag(msg.accountId, msg.uid, next, mb);
    } catch (e) {
      setFolderMessages((prev) =>
        prev.map((m) => (m.accountId === msg.accountId && m.uid === msg.uid ? { ...m, flagged: prevFlagged } : m)),
      );
      setDetail((prev) =>
        prev && prev.accountId === msg.accountId && prev.uid === msg.uid
          ? { ...prev, flagged: prevFlagged }
          : prev,
      );
      showToast(String(e));
    }
  };

  const removeFromLocalView = (accountId: string, uid: number) => {
    setFolderMessages((prev) => prev.filter((m) => !(m.accountId === accountId && m.uid === uid)));
    if (selectedMsgKey && selectedMsgKey.accountId === accountId && selectedMsgKey.uid === uid) {
      setSelectedMsgKey(null);
      setDetail(null);
    }
    setConfirmPermanent(null);
  };

  const handleMove = async (
    msg: { accountId: string; uid: number; mailbox?: string },
    target: 'trash' | 'junk' | 'inbox',
  ) => {
    const fromMb = msg.mailbox || selection.mailbox || 'INBOX';
    const prevList = folderMessages;
    const prevSelected = selectedMsgKey;
    const prevDetail = detail;
    const label =
      target === 'trash'
        ? '已移到垃圾箱'
        : target === 'junk'
          ? '已移到垃圾邮件'
          : '已移回收件箱';
    removeFromLocalView(msg.accountId, msg.uid);
    showToast(label);
    try {
      await moveMailMessage(msg.accountId, msg.uid, fromMb, target);
    } catch (e) {
      setFolderMessages(prevList);
      setSelectedMsgKey(prevSelected);
      setDetail(prevDetail);
      showToast(String(e));
    }
  };

  const handleDeletePermanent = async (msg: { accountId: string; uid: number; mailbox?: string }) => {
    const mb = msg.mailbox || selection.mailbox || 'INBOX';
    const key = `${msg.accountId}:${msg.uid}`;
    if (confirmPermanent !== key) {
      setConfirmPermanent(key);
      showToast('再次点击确认彻底删除');
      return;
    }
    const prevList = folderMessages;
    const prevSelected = selectedMsgKey;
    const prevDetail = detail;
    removeFromLocalView(msg.accountId, msg.uid);
    showToast('已彻底删除');
    try {
      await deleteMailPermanent(msg.accountId, msg.uid, mb);
    } catch (e) {
      setFolderMessages(prevList);
      setSelectedMsgKey(prevSelected);
      setDetail(prevDetail);
      showToast(String(e));
    }
  };

  useEffect(() => {
    if (accounts.length === 0) return;
    if (!sendAccountId || !accounts.some((a) => a.id === sendAccountId)) {
      setSendAccountId(accounts[0].id);
    }
  }, [accounts, sendAccountId]);

  const handleOpenCompose = (opts?: { reply?: MailDetail }) => {
    setView('mail');
    setRightMode('compose');
    setComposeError(null);
    if (opts?.reply) {
      setSendAccountId(opts.reply.accountId || accounts[0]?.id || '');
      setTo(opts.reply.fromEmail || opts.reply.fromName);
      setSubject(
        opts.reply.subject.toLowerCase().startsWith('re:')
          ? opts.reply.subject
          : `Re: ${opts.reply.subject}`,
      );
      setInReplyTo(opts.reply.messageId || null);
      setBody('');
    } else {
      const preferred =
        selection.kind === 'folder' ? selection.accountId : accounts[0]?.id || '';
      setSendAccountId(preferred);
      setTo('');
      setSubject('');
      setBody('');
      setInReplyTo(null);
    }
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sendAccountId || sending) return;
    setSending(true);
    setComposeError(null);
    try {
      await sendMailMessage(sendAccountId, {
        to: to.trim(),
        subject: subject.trim(),
        body,
        inReplyTo,
      });
      showToast('邮件已发送');
      setRightMode('read');
      setTo('');
      setSubject('');
      setBody('');
      setInReplyTo(null);
    } catch (err) {
      const msg = String(err);
      setComposeError(msg);
      showToast(msg);
    } finally {
      setSending(false);
    }
  };

  const handleDefaultViewChange = (mode: MailViewMode) => {
    setDefaultViewPref(mode);
    setDefaultMailView(mode);
    if (detail) {
      setReadFormat(detail.htmlBody && mode === 'html' ? 'html' : 'text');
    }
    showToast(mode === 'html' ? '默认打开 HTML 视图' : '默认打开纯文本视图');
  };

  // HTML iframe link interceptor + auto height
  const handleHtmlLoad = () => {
    const frame = iframeRef.current;
    if (!frame) return;
    try {
      const doc = frame.contentDocument;
      if (!doc) return;
      const measure = () => {
        const h = Math.max(doc.body?.scrollHeight ?? 0, 120);
        setIframeHeight(h + 12);
      };
      measure();
      window.setTimeout(() => {
        if (iframeRef.current?.contentDocument === doc) measure();
      }, 180);
      for (const image of doc.images) {
        if (!image.complete) image.addEventListener('load', measure, { once: true });
      }
      doc.addEventListener('click', (ev) => {
        const target = ev.target as Element | null;
        const anchor = target?.closest('a[href]') as HTMLAnchorElement | null;
        if (!anchor) return;
        const href = anchor.getAttribute('href') || '';
        if (href) {
          ev.preventDefault();
          void openMailExternalUrl(href);
        }
      });
    } catch {
      // Cross-origin fallback
    }
  };

  // Settings form handlers
  const isGmailForm =
    presetId === 'gmail' ||
    /@(gmail|googlemail)\.com$/i.test(form.email.trim()) ||
    form.imapHost.trim().toLowerCase() === 'imap.gmail.com';
  const activeAuthMode: MailAuthMode =
    isGmailForm && hasExistingOAuth && form.authMode === 'google_oauth'
      ? 'google_oauth'
      : 'password';

  const handlePresetPick = (id: string) => {
    setPresetId(id);
    const p = MAIL_PRESETS.find((x) => x.id === id);
    if (!p || p.id === 'custom') return;
    setForm((prev) => ({
      ...prev,
      authMode: id === 'gmail' ? prev.authMode ?? 'password' : 'password',
      imapHost: p.imapHost,
      imapPort: p.imapPort,
      imapSecurity: p.imapSecurity,
      smtpHost: p.smtpHost,
      smtpPort: p.smtpPort,
      smtpSecurity: p.smtpSecurity,
      displayName: prev.displayName || p.label,
    }));
  };

  const handleEmailChange = (val: string) => {
    setForm((prev) => {
      const detected = detectMailPreset(val);
      if (detected && (!prev.imapHost || prev.email === '')) {
        setPresetId(detected.id);
        return {
          ...prev,
          email: val,
          displayName: prev.displayName || detected.label,
          imapHost: detected.imapHost,
          imapPort: detected.imapPort,
          imapSecurity: detected.imapSecurity,
          smtpHost: detected.smtpHost,
          smtpPort: detected.smtpPort,
          smtpSecurity: detected.smtpSecurity,
        };
      }
      return { ...prev, email: val };
    });
  };

  const handleTestAccount = async () => {
    setTesting(true);
    setFormError(null);
    setFormNotice(null);
    setTestResult(null);
    try {
      const res = await testMailAccount(isAddingNew ? null : editingId, {
        ...form,
        authMode: activeAuthMode,
      });
      setTestResult(res);
    } catch (e) {
      setFormError(String(e));
    } finally {
      setTesting(false);
    }
  };

  const handleSaveAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setFormError(null);
    setFormNotice(null);
    try {
      const saved = await saveMailAccount(isAddingNew ? null : editingId, {
        ...form,
        authMode: activeAuthMode,
      });
      setEditingId(saved.id);
      setIsAddingNew(false);
      hydratedKeyRef.current = saved.id;
      setHasExistingPassword(saved.hasPassword);
      setHasExistingOAuth(saved.hasOAuth);
      setForm((prev) => ({ ...prev, password: '', authMode: saved.authMode }));
      setExpandedAccounts((prev) => ({ ...prev, [saved.id]: true }));
      void loadAccountFolders(saved.id, true);
      showToast('已保存并开始同步');
      setFormNotice('已保存并开始同步');
    } catch (err) {
      setFormError(String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteAccount = async () => {
    if (!editingId) return;
    setBusy(true);
    setFormError(null);
    try {
      await deleteMailAccount(editingId);
      setEditingId(null);
      setIsAddingNew(true);
      setFoldersByAccount((prev) => {
        const next = { ...prev };
        delete next[editingId];
        return next;
      });
      showToast('已移除账号');
    } catch (err) {
      setFormError(String(err));
    } finally {
      setBusy(false);
    }
  };

  React.useLayoutEffect(() => {
    if (!embedded) return;
    embedded.guard.current = () => {
      if (sending || busy) return false;
      if (discard && !allowed.current) {
        setDiscard(false);
        return false;
      }
      if (!allowed.current && (to || subject || body)) {
        setDiscard(true);
        return false;
      }
      return true;
    };
    return () => { embedded.guard.current = null; };
  }, [embedded, sending, busy, discard, to, subject, body]);

  // Window chrome controls
  const winMinimize = () => {
    if (isTauri()) void getCurrentWindow().minimize();
  };
  const winToggleMaximize = () => {
    if (isTauri()) void getCurrentWindow().toggleMaximize();
  };
  const winClose = () => {
    if (isTauri()) void getCurrentWindow().close();
  };

  const currentIsTrash = selection.role === 'trash';
  const currentIsJunk = selection.role === 'junk';
  const currentHeaderTitle =
    selection.kind === 'unified'
      ? accounts.length >= 2
        ? '全部收件箱'
        : accounts[0]
          ? accountTitle(accounts[0])
          : '收件箱'
      : selection.label;

  const plainSegments = useMemo(
    () => (detail ? parseMailPlainText(detail.textBody) : []),
    [detail],
  );

  const activeAccountColor = (accId: string) =>
    accounts.find((a) => a.id === accId)?.color || '#2563eb';
  const activeAccountLabel = (accId: string) => {
    const a = accounts.find((x) => x.id === accId);
    return a ? accountTitle(a) : '';
  };

  const scrollTone = embedded ? (embedded.dark ? ' aura-scroll-glass-light-ink' : ' aura-scroll-glass-dark-ink') : '';
  const composeInput = (
    <textarea
    className="mail-compose-textarea aura-scroll"
    required
    placeholder="输入邮件正文…"
    value={body}
    onChange={(e) => setBody(e.target.value)}
  />
  );
  const shell = (
    <div className="mail-shell" style={embedded ? {zoom:embedded.zoom} : undefined}
      role={embedded ? 'dialog' : undefined} aria-modal={embedded ? true : undefined} aria-label="Aura 邮箱">
      {/* Custom Frameless Aura Titlebar */}
      <header
        className="mail-titlebar"
        data-tauri-drag-region={standalone ? true : undefined}
        onDoubleClick={standalone ? winToggleMaximize : undefined}
      >
        <div className="mail-titlebar-brand">
          <span className="md3-icon-badge mail-titlebar-badge">
            <Mail size={15} />
          </span>
          <span>Aura 邮箱</span>
        </div>
        {embedded ? (
          <button type="button" aria-label="关闭邮箱" className="md3-icon-btn" onClick={embedded.close}>
            <X size={18} />
          </button>
        ) : (
        <div className="mail-win-controls">
          <button
            type="button"
            className="md3-icon-btn mail-win-btn"
            aria-label="最小化"
            onClick={winMinimize}
          >
            <Minus size={15} />
          </button>
          <button
            type="button"
            className="md3-icon-btn mail-win-btn"
            aria-label={maximized ? '还原' : '最大化'}
            onClick={winToggleMaximize}
          >
            {maximized ? <Copy size={12} /> : <Square size={12} />}
          </button>
          <button
            type="button"
            className="md3-icon-btn mail-win-btn mail-win-btn-close"
            aria-label="关闭"
            onClick={winClose}
          >
            <X size={15} />
          </button>
        </div>
        )}
      </header>

      {view === 'settings' ? (
        <div className="mail-settings-wrap" inert={discard}>
          <div className="mail-settings-head">
            <div className="flex items-center gap-2.5">
              {accounts.length > 0 && (
                <button
                  type="button"
                  className="md3-btn md3-btn-tonal"
                  style={{ minHeight: 34, padding: '0 14px' }}
                  onClick={() => setView('mail')}
                >
                  <ArrowLeft size={14} />
                  <span>返回邮箱</span>
                </button>
              )}
              <strong style={{ fontSize: 15 }}>账号与设置</strong>
            </div>

            <div className="flex items-center gap-2">
              <span className="text-[12px] md3-muted">默认视图</span>
              <div className="md3-segmented">
                {(['html', 'text'] as const).map((id) => {
                  const active = defaultViewPref === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => handleDefaultViewChange(id)}
                    >
                      {active && (
                        <SharedPill layoutId="mail-default-view-pill" className="md3-segment-pill" />
                      )}
                      <span className="relative z-10 inline-flex items-center gap-1">
                        {active && <Check size={12} strokeWidth={2.75} />}
                        {id === 'html' ? 'HTML' : '纯文本'}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="mail-settings-body">
            <aside className="mail-settings-side">
              <ScrollArea className={'flex-1 min-h-0' + scrollTone} contentClassName="p-2.5 flex flex-col gap-1.5" trackInset={4}>
                {accounts.length === 0 ? (
                  <div className="px-2 py-8 text-center text-[12px] md3-muted">暂未接入邮箱</div>
                ) : (
                  accounts.map((acc) => {
                    const active = !isAddingNew && editingId === acc.id;
                    return (
                      <button
                        key={acc.id}
                        type="button"
                        className="mail-nav-item"
                        data-active={active}
                        style={{ minHeight: 48, padding: '6px 10px' }}
                        onClick={() => {
                          setIsAddingNew(false);
                          setEditingId(acc.id);
                        }}
                      >
                        <i
                          className="mail-acc-dot"
                          style={{ background: acc.color || '#2563eb' }}
                          aria-hidden
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 text-[12.5px] font-semibold">
                            <span className="truncate">{accountTitle(acc)}</span>
                            {acc.realtime && <i className="mail-live-dot" data-aura-tip="实时推送已连接" />}
                          </div>
                          <div className="truncate text-[11px] opacity-70">{acc.email}</div>
                        </div>
                        {acc.unread > 0 && <span className="mail-nav-count">{acc.unread}</span>}
                      </button>
                    );
                  })
                )}
              </ScrollArea>
              <div className="p-2.5 border-t" style={{ borderColor: 'color-mix(in srgb, var(--md-sys-color-outline-variant) 38%, transparent)' }}>
                <button
                  type="button"
                  className="md3-btn md3-btn-tonal w-full"
                  onClick={() => {
                    setIsAddingNew(true);
                    setEditingId(null);
                  }}
                >
                  <Plus size={15} />
                  <span>添加邮箱</span>
                </button>
              </div>
            </aside>

            <main className="mail-settings-main">
              <form className="flex flex-col flex-1 min-h-0" onSubmit={handleSaveAccount}>
                <ScrollArea className={'flex-1 min-h-0' + scrollTone} contentClassName="p-5 flex flex-col gap-3.5 max-w-[680px]" trackInset={6}>
                  {formError && (
                    <div className="md3-error-banner flex items-center gap-2">
                      <AlertCircle size={15} className="shrink-0" />
                      <span>{formError}</span>
                    </div>
                  )}
                  {formNotice && (
                    <div
                      className="flex items-center gap-2 px-3.5 py-2.5 rounded-2xl text-[12.5px]"
                      style={{
                        background: 'var(--md-sys-color-primary-container)',
                        color: 'var(--md-sys-color-on-primary-container)',
                      }}
                    >
                      <CheckCircle2 size={15} />
                      <span>{formNotice}</span>
                    </div>
                  )}

                  <div className="flex flex-wrap gap-1.5">
                    {MAIL_PRESETS.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        className={`md3-chip px-3 py-1.5 text-[12px] cursor-pointer ${presetId === p.id ? 'md3-chip-active' : ''}`}
                        onClick={() => handlePresetPick(p.id)}
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>

                  <label className="flex flex-col gap-1">
                    <span className="text-[11.5px] font-medium md3-muted">邮箱地址</span>
                    <input
                      className="md3-input w-full"
                      style={{ height: 40, fontSize: 13 }}
                      type="email"
                      required
                      placeholder="you@example.com"
                      value={form.email}
                      onChange={(e) => handleEmailChange(e.target.value)}
                    />
                  </label>

                  <div className="grid grid-cols-2 gap-3">
                    <label className="flex flex-col gap-1">
                      <span className="text-[11.5px] font-medium md3-muted">发件人名称</span>
                      <input
                        className="md3-input w-full"
                        style={{ height: 40, fontSize: 13 }}
                        placeholder="对方看到的名字（留空则显示邮箱）"
                        value={form.senderName}
                        onChange={(e) => setForm((prev) => ({ ...prev, senderName: e.target.value }))}
                      />
                    </label>
                    <label className="flex flex-col gap-1">
                      <span className="text-[11.5px] font-medium md3-muted">备注名称</span>
                      <input
                        className="md3-input w-full"
                        style={{ height: 40, fontSize: 13 }}
                        placeholder="列表显示名，如 QQ邮箱"
                        value={form.displayName}
                        onChange={(e) => setForm((prev) => ({ ...prev, displayName: e.target.value }))}
                      />
                    </label>
                  </div>

                  {isGmailForm && hasExistingOAuth && (
                    <div className="flex flex-col gap-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11.5px] font-medium md3-muted">认证方式</span>
                        <div className="md3-segmented">
                          {(
                            [
                              ['password', 'IMAP 密码（优先）'],
                              ['google_oauth', 'Google 免密码'],
                            ] as const
                          ).map(([modeId, label]) => {
                            const active = activeAuthMode === modeId;
                            return (
                              <button
                                key={modeId}
                                type="button"
                                aria-pressed={active}
                                style={{ height: 30, fontSize: 12, padding: '0 12px' }}
                                onClick={() => setForm((prev) => ({ ...prev, authMode: modeId }))}
                              >
                                {active && (
                                  <SharedPill layoutId="mail-gmail-auth-pill" className="md3-segment-pill" />
                                )}
                                <span className="relative z-10 inline-flex items-center gap-1">
                                  {active && <Check size={12} strokeWidth={2.75} />}
                                  {label}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      {activeAuthMode === 'google_oauth' && (
                        <div
                          className="flex items-center gap-2 rounded-2xl px-4 py-2.5 text-[12.5px] font-medium"
                          style={{ background: 'var(--md-sys-color-surface-container-highest)' }}
                        >
                          <CheckCircle2 size={15} style={{ color: 'var(--md-sys-color-primary)' }} />
                          <span>已通过 Google 账号免密码授权</span>
                        </div>
                      )}
                    </div>
                  )}

                  {activeAuthMode === 'password' && (
                    <label className="flex flex-col gap-1">
                      <span className="text-[11.5px] font-medium md3-muted flex items-center gap-1">
                        <ShieldCheck size={12} />
                        授权码 / 密码{hasExistingPassword ? '（已加密保存，留空不修改）' : ''}
                      </span>
                      <div className="relative flex items-center">
                        <input
                          className="md3-input w-full pr-10"
                          style={{ height: 40, fontSize: 13 }}
                          type={showPassword ? 'text' : 'password'}
                          required={!hasExistingPassword}
                          placeholder={hasExistingPassword ? '••••••••' : '客户端授权码 / 应用专用密码'}
                          value={form.password}
                          onChange={(e) => setForm((prev) => ({ ...prev, password: e.target.value }))}
                        />
                        <button
                          type="button"
                          className="md3-icon-btn absolute right-1"
                          style={{ width: 32, height: 32 }}
                          aria-label={showPassword ? '隐藏' : '显示'}
                          onClick={() => setShowPassword((v) => !v)}
                        >
                          {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                        </button>
                      </div>
                    </label>
                  )}

                  <div className="grid grid-cols-[1fr_84px_102px] gap-2.5">
                    <label className="flex flex-col gap-1">
                      <span className="text-[11.5px] font-medium md3-muted">IMAP 服务器</span>
                      <input
                        className="md3-input w-full"
                        style={{ height: 40, fontSize: 13 }}
                        required
                        value={form.imapHost}
                        onChange={(e) => setForm((prev) => ({ ...prev, imapHost: e.target.value }))}
                      />
                    </label>
                    <label className="flex flex-col gap-1">
                      <span className="text-[11.5px] font-medium md3-muted">端口</span>
                      <input
                        className="md3-input w-full"
                        style={{ height: 40, fontSize: 13 }}
                        type="number"
                        required
                        value={form.imapPort}
                        onChange={(e) =>
                          setForm((prev) => ({ ...prev, imapPort: Number(e.target.value) || 0 }))
                        }
                      />
                    </label>
                    <label className="flex flex-col gap-1">
                      <span className="text-[11.5px] font-medium md3-muted">加密</span>
                      <select
                        className="md3-input w-full px-2.5"
                        style={{ height: 40, fontSize: 12.5 }}
                        value={form.imapSecurity}
                        onChange={(e) =>
                          setForm((prev) => ({
                            ...prev,
                            imapSecurity: e.target.value as MailSecurity,
                          }))
                        }
                      >
                        <option value="tls">SSL/TLS</option>
                        <option value="starttls">STARTTLS</option>
                      </select>
                    </label>
                  </div>

                  <div className="grid grid-cols-[1fr_84px_102px] gap-2.5">
                    <label className="flex flex-col gap-1">
                      <span className="text-[11.5px] font-medium md3-muted">SMTP 服务器</span>
                      <input
                        className="md3-input w-full"
                        style={{ height: 40, fontSize: 13 }}
                        required
                        value={form.smtpHost}
                        onChange={(e) => setForm((prev) => ({ ...prev, smtpHost: e.target.value }))}
                      />
                    </label>
                    <label className="flex flex-col gap-1">
                      <span className="text-[11.5px] font-medium md3-muted">端口</span>
                      <input
                        className="md3-input w-full"
                        style={{ height: 40, fontSize: 13 }}
                        type="number"
                        required
                        value={form.smtpPort}
                        onChange={(e) =>
                          setForm((prev) => ({ ...prev, smtpPort: Number(e.target.value) || 0 }))
                        }
                      />
                    </label>
                    <label className="flex flex-col gap-1">
                      <span className="text-[11.5px] font-medium md3-muted">加密</span>
                      <select
                        className="md3-input w-full px-2.5"
                        style={{ height: 40, fontSize: 12.5 }}
                        value={form.smtpSecurity}
                        onChange={(e) =>
                          setForm((prev) => ({
                            ...prev,
                            smtpSecurity: e.target.value as MailSecurity,
                          }))
                        }
                      >
                        <option value="tls">SSL/TLS</option>
                        <option value="starttls">STARTTLS</option>
                      </select>
                    </label>
                  </div>

                  <div className="flex items-center justify-between gap-3 pt-1">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={form.notify}
                      className="flex flex-1 items-center justify-between px-4 py-2.5 rounded-2xl cursor-pointer"
                      style={{ background: 'var(--md-sys-color-surface-container-highest)' }}
                      onClick={() => setForm((prev) => ({ ...prev, notify: !prev.notify }))}
                    >
                      <span className="text-[13px] font-medium">实时新邮件通知</span>
                      <span className="md3-switch">
                        <span className="md3-switch-thumb">
                          {form.notify && <Check size={13} strokeWidth={3} />}
                        </span>
                      </span>
                    </button>
                    <button
                      type="button"
                      className="md3-btn md3-btn-tonal"
                      onClick={() => void testMailNotification()}
                    >
                      <Bell size={14} />
                      <span>试弹通知</span>
                    </button>
                  </div>

                  {testResult && (
                    <div
                      className="flex items-center gap-2 px-3.5 py-2.5 rounded-2xl text-[12.5px]"
                      style={{
                        background:
                          testResult.imapOk && testResult.smtpOk
                            ? 'var(--md-sys-color-primary-container)'
                            : 'var(--md-sys-color-error-container)',
                        color:
                          testResult.imapOk && testResult.smtpOk
                            ? 'var(--md-sys-color-on-primary-container)'
                            : 'var(--md-sys-color-on-error-container)',
                      }}
                    >
                      {testResult.imapOk && testResult.smtpOk ? (
                        <CheckCircle2 size={15} className="shrink-0" />
                      ) : (
                        <AlertCircle size={15} className="shrink-0" />
                      )}
                      <span className="selectable">{testResult.message}</span>
                    </div>
                  )}
                </ScrollArea>

                <div
                  className="flex items-center justify-between gap-2 px-5 py-3 border-t shrink-0"
                  style={{ borderColor: 'color-mix(in srgb, var(--md-sys-color-outline-variant) 38%, transparent)' }}
                >
                  <div>
                    {!isAddingNew && editingId && (
                      <button
                        type="button"
                        className="md3-btn md3-btn-text"
                        style={{ color: 'var(--md-sys-color-error)' }}
                        disabled={busy}
                        onClick={() => void handleDeleteAccount()}
                      >
                        <Trash2 size={14} />
                        <span>移除账号</span>
                      </button>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      className="md3-btn md3-btn-tonal"
                      disabled={testing || busy}
                      onClick={() => void handleTestAccount()}
                    >
                      {testing ? '测试中…' : '测试连接'}
                    </button>
                    <button
                      type="submit"
                      className="md3-btn md3-btn-filled"
                      disabled={busy || testing}
                    >
                      {busy ? '保存中…' : '保存并同步'}
                    </button>
                  </div>
                </div>
              </form>
            </main>
          </div>
        </div>
      ) : (
        <div className="mail-body" inert={discard}>
          {/* Left Rail: Unified Inbox + Account Partitions + Settings Entry */}
          <aside className="mail-rail">
            <div className="mail-rail-top">
              <button
                type="button"
                className="md3-btn md3-btn-filled w-full"
                onClick={() => handleOpenCompose()}
              >
                <Send size={14} />
                <span>写邮件</span>
              </button>
            </div>

            <ScrollArea className={'mail-rail-scroll' + scrollTone} contentClassName="mail-rail-inner" trackInset={4}>
              {accounts.length >= 2 && (
                <button
                  type="button"
                  className="mail-nav-item"
                  data-active={selection.kind === 'unified'}
                  onClick={handleSelectUnified}
                >
                  <Inbox size={15} />
                  <span className="truncate">全部收件箱</span>
                  {unifiedInbox.unread > 0 && (
                    <span className="mail-nav-count">{unifiedInbox.unread}</span>
                  )}
                </button>
              )}

              {accounts.map((acc) => {
                const expanded = !!expandedAccounts[acc.id];
                const folders = foldersByAccount[acc.id] ?? [
                  { name: acc.mailbox || 'INBOX', displayName: '收件箱', role: 'inbox', selectable: true, unread: acc.unread },
                ];
                const accountActive = selection.kind === 'folder' && selection.accountId === acc.id;
                return (
                  <div key={acc.id} className="mail-acc-group">
                    <button
                      type="button"
                      className="mail-nav-item mail-acc-trigger"
                      aria-expanded={expanded}
                      data-active={accountActive && !expanded}
                      data-has-active={accountActive}
                      onClick={() => handleToggleAccountExpand(acc.id)}
                    >
                      <i
                        className="mail-acc-dot"
                        style={{ background: acc.color || '#2563eb' }}
                        aria-hidden
                      />
                      <span className="truncate font-semibold">{accountTitle(acc)}</span>
                      {acc.realtime && <i className="mail-live-dot" data-aura-tip="实时推送已连接" />}
                      <span className="mail-acc-trail">
                        {acc.unread > 0 && <span className="mail-nav-count">{acc.unread}</span>}
                        <ChevronRight size={14} className="mail-acc-chevron" data-expanded={expanded} />
                      </span>
                    </button>
                    {expanded &&
                      folders.map((folder) => {
                        const isActive =
                          selection.kind === 'folder' &&
                          selection.accountId === acc.id &&
                          selection.mailbox === folder.name;
                        const badge = folder.role === 'inbox' ? acc.unread : folder.unread ?? 0;
                        return (
                          <button
                            key={folder.name}
                            type="button"
                            className="mail-nav-item mail-nav-folder"
                            data-active={isActive}
                            onClick={() => handleSelectAccountFolder(acc, folder)}
                          >
                            {folderIcon(folder.role, 13)}
                            <span className="truncate">{folder.displayName}</span>
                            {badge > 0 && folder.role === 'inbox' && (
                              <span
                                className="ml-auto text-[11px] font-semibold opacity-75"
                              >
                                {badge}
                              </span>
                            )}
                          </button>
                        );
                      })}
                  </div>
                );
              })}
            </ScrollArea>

            <div className="mail-rail-footer">
              <button
                type="button"
                className="mail-nav-item flex-1"
                style={{ minHeight: 34 }}
                onClick={() => {
                  if (selection.kind === 'folder') {
                    setEditingId(selection.accountId);
                    setIsAddingNew(false);
                  } else if (accounts[0]) {
                    setEditingId(accounts[0].id);
                    setIsAddingNew(false);
                  }
                  setView('settings');
                }}
              >
                <Settings size={14} />
                <span className="truncate">账号与设置</span>
              </button>
              <button
                type="button"
                className="md3-icon-btn"
                style={{ width: 32, height: 32 }}
                data-aura-tip="添加邮箱"
                aria-label="添加邮箱"
                onClick={() => {
                  setIsAddingNew(true);
                  setEditingId(null);
                  setView('settings');
                }}
              >
                <Plus size={15} />
              </button>
            </div>
          </aside>

          {/* Middle Pane: Message List */}
          <section className="mail-list-pane">
            <div className="mail-list-head">
              <span className="mail-list-title" data-aura-tip={currentHeaderTitle}>
                {currentHeaderTitle}
              </span>
              <button
                type="button"
                className="md3-icon-btn"
                style={{ width: 30, height: 30 }}
                aria-label="刷新"
                data-aura-tip="刷新"
                onClick={() => void loadFolderList(selection)}
              >
                <RefreshCw size={14} className={loadingList ? 'animate-spin' : ''} />
              </button>
            </div>

            <div className="mail-list-controls">
              <div className="md3-search-bar" style={{ height: 36, padding: '0 12px', gap: 7 }}>
                <Search size={14} className="md3-muted shrink-0" />
                <input
                  placeholder="搜索发件人或主题"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
                {searchQuery && (
                  <button
                    type="button"
                    aria-label="清除搜索"
                    className="md3-icon-btn"
                    style={{ width: 22, height: 22 }}
                    onClick={() => setSearchQuery('')}
                  >
                    <X size={12} />
                  </button>
                )}
              </div>
              <div className="flex items-center gap-1.5">
                {(['all', 'unread', 'flagged'] as FilterMode[]).map((f) => (
                  <button
                    key={f}
                    type="button"
                    className={`md3-chip px-2.5 py-1 text-[11.5px] cursor-pointer ${filterMode === f ? 'md3-chip-active' : ''}`}
                    onClick={() => setFilterMode(f)}
                  >
                    {f === 'all' ? '全部' : f === 'unread' ? '未读' : '星标'}
                  </button>
                ))}
              </div>
            </div>

            <ScrollArea className={'mail-list-scroll' + scrollTone} contentClassName="mail-list-inner" trackInset={4}>
              {filteredMessages.length === 0 ? (
                <div className="py-12 text-center text-[12.5px] md3-muted">
                  {loadingList ? '正在加载…' : '暂无邮件'}
                </div>
              ) : (
                filteredMessages.map((msg) => {
                  const mb = msg.mailbox || selection.mailbox || 'INBOX';
                  const selected =
                    rightMode === 'read' &&
                    selectedMsgKey?.accountId === msg.accountId &&
                    selectedMsgKey?.uid === msg.uid &&
                    selectedMsgKey?.mailbox === mb;
                  return (
                    <div
                      key={`${msg.accountId}:${mb}:${msg.uid}`}
                      role="button"
                      tabIndex={0}
                      className="mail-row"
                      data-selected={selected}
                      data-unread={!msg.seen}
                      onClick={() => {
                        setRightMode('read');
                        setSelectedMsgKey({ accountId: msg.accountId, uid: msg.uid, mailbox: mb });
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setRightMode('read');
                          setSelectedMsgKey({ accountId: msg.accountId, uid: msg.uid, mailbox: mb });
                        }
                      }}
                    >
                      <span className="mail-row-unread-dot" aria-hidden />
                      <div className="min-w-0 flex-1 flex flex-col gap-0.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="flex items-center gap-1.5 min-w-0">
                            {selection.kind === 'unified' && accounts.length >= 2 && (
                              <i
                                className="mail-acc-dot"
                                style={{ background: msg.accountColor || activeAccountColor(msg.accountId) }}
                                data-aura-tip={msg.accountLabel || activeAccountLabel(msg.accountId)}
                              />
                            )}
                            <strong
                              className={`truncate text-[12.5px] ${!msg.seen ? 'font-bold' : 'font-medium'}`}
                            >
                              {msg.fromName}
                            </strong>
                          </span>
                          <span className="flex items-center gap-1 shrink-0 text-[10.5px] opacity-70">
                            {msg.flagged && <Star size={11} fill="currentColor" style={{ color: '#f59e0b' }} />}
                            {msg.hasAttachments && <Paperclip size={10} />}
                            <time>{formatMailTime(msg.dateTs)}</time>
                          </span>
                        </div>
                        <div
                          data-shared={`mail-${msg.accountId}-${msg.uid}`}
                          className={`truncate text-[12px] ${!msg.seen ? 'font-semibold' : 'opacity-90'}`}
                        >
                          {msg.subject}
                        </div>
                        {msg.snippet && (
                          <div className="truncate text-[11px] opacity-68 pr-14">
                            {msg.snippet}
                          </div>
                        )}
                      </div>

                      <div className="mail-row-actions" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          className="mail-row-action-btn"
                          aria-label={msg.seen ? '标为未读' : '标为已读'}
                          data-aura-tip={msg.seen ? '标为未读' : '标为已读'}
                          onClick={() => void handleToggleSeen({ ...msg, mailbox: mb })}
                        >
                          {msg.seen ? <Mail size={12} /> : <MailOpen size={12} />}
                        </button>
                        <button
                          type="button"
                          className="mail-row-action-btn"
                          aria-label={msg.flagged ? '取消星标' : '星标'}
                          data-aura-tip={msg.flagged ? '取消星标' : '星标'}
                          onClick={() => void handleToggleFlag({ ...msg, mailbox: mb })}
                        >
                          <Star
                            size={12}
                            fill={msg.flagged ? 'currentColor' : 'none'}
                            style={msg.flagged ? { color: '#f59e0b' } : undefined}
                          />
                        </button>
                        <button
                          type="button"
                          className="mail-row-action-btn"
                          data-danger="true"
                          aria-label={currentIsTrash ? '彻底删除' : '移到垃圾箱'}
                          data-aura-tip={currentIsTrash ? '彻底删除' : '移到垃圾箱'}
                          onClick={() => {
                            if (currentIsTrash) void handleDeletePermanent({ ...msg, mailbox: mb });
                            else void handleMove({ ...msg, mailbox: mb }, 'trash');
                          }}
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </ScrollArea>
          </section>

          {/* Right Pane: Reader or Composer */}
          <main className="mail-detail-pane">
            {rightMode === 'compose' ? (
              <form className="flex flex-col flex-1 min-h-0" onSubmit={handleSend}>
                <div className="mail-detail-toolbar">
                  <strong style={{ fontSize: 13.5 }}>写邮件</strong>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      className="md3-btn md3-btn-text"
                      style={{ minHeight: 32, padding: '0 12px' }}
                      onClick={() => setRightMode('read')}
                    >
                      取消
                    </button>
                    <button
                      type="submit"
                      className="md3-btn md3-btn-filled"
                      style={{ minHeight: 32, padding: '0 16px' }}
                      disabled={sending || !sendAccountId}
                    >
                      <Send size={13} />
                      <span>{sending ? '发送中…' : '发送'}</span>
                    </button>
                  </div>
                </div>
                <div className="flex flex-col flex-1 min-h-0 p-5 gap-3">
                  {composeError && (
                    <div className="md3-error-banner flex items-center gap-2 shrink-0">
                      <AlertCircle size={15} className="shrink-0" />
                      <span className="selectable">{composeError}</span>
                    </div>
                  )}
                  {accounts.length >= 2 && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[11.5px] md3-muted mr-1">发件账号</span>
                      {accounts.map((acc) => (
                        <button
                          key={acc.id}
                          type="button"
                          className={`md3-chip px-3 py-1 text-[12px] cursor-pointer flex items-center gap-1.5 ${sendAccountId === acc.id ? 'md3-chip-active' : ''}`}
                          onClick={() => setSendAccountId(acc.id)}
                        >
                          <i
                            className="mail-acc-dot"
                            style={{ background: acc.color || '#2563eb' }}
                            aria-hidden
                          />
                          {accountTitle(acc)}
                        </button>
                      ))}
                    </div>
                  )}
                  <input
                    className="md3-input w-full"
                    style={{ height: 40, fontSize: 13 }}
                    required
                    placeholder="收件人（多个用逗号分隔）"
                    value={to}
                    onChange={(e) => setTo(e.target.value)}
                  />
                  <input
                    className="md3-input w-full"
                    style={{ height: 40, fontSize: 13 }}
                    required
                    placeholder="主题"
                    value={subject}
                    onChange={(e) => setSubject(e.target.value)}
                  />
                  {embedded ? (
                    <ScrollArea className={'mail-compose-scroll flex-1 min-h-0' + scrollTone}
                      contentClassName="min-h-full" trackInset={6}>
                      {composeInput}
                    </ScrollArea>
                  ) : composeInput}
                </div>
              </form>
            ) : !selectedMsgKey ? (
              <div className="flex-1 flex flex-col items-center justify-center gap-2.5 md3-muted">
                <Mail size={34} strokeWidth={1.5} />
                <span className="text-[13px]">选择一封邮件阅读</span>
              </div>
            ) : loadingDetail ? (
              <div className="flex-1 flex items-center justify-center text-[13px] md3-muted">
                正在读取邮件…
              </div>
            ) : detail ? (
              <>
                <div className="mail-detail-toolbar">
                  <div className="flex items-center gap-1 min-w-0">
                    <button
                      type="button"
                      className="md3-btn md3-btn-tonal shrink-0"
                      style={{ minHeight: 30, padding: '0 11px', fontSize: 12 }}
                      onClick={() => handleOpenCompose({ reply: detail })}
                    >
                      <Reply size={13} />
                      <span>回复</span>
                    </button>
                    <button
                      type="button"
                      className="md3-icon-btn shrink-0"
                      style={{ width: 30, height: 30 }}
                      aria-label={detail.seen ? '标为未读' : '标为已读'}
                      data-aura-tip={detail.seen ? '标为未读' : '标为已读'}
                      onClick={() => void handleToggleSeen(detail)}
                    >
                      {detail.seen ? <Mail size={14} /> : <MailOpen size={14} />}
                    </button>
                    <button
                      type="button"
                      className="md3-icon-btn shrink-0"
                      style={{ width: 30, height: 30 }}
                      aria-label={detail.flagged ? '取消星标' : '星标'}
                      data-aura-tip={detail.flagged ? '取消星标' : '星标'}
                      onClick={() => void handleToggleFlag(detail)}
                    >
                      <Star
                        size={14}
                        fill={detail.flagged ? 'currentColor' : 'none'}
                        style={detail.flagged ? { color: '#f59e0b' } : undefined}
                      />
                    </button>
                    {(currentIsTrash || currentIsJunk) ? (
                      <button
                        type="button"
                        className="md3-btn md3-btn-outlined shrink-0"
                        style={{ minHeight: 30, padding: '0 10px', fontSize: 11.5 }}
                        onClick={() => void handleMove(detail, 'inbox')}
                      >
                        <RotateCcw size={12} />
                        <span>恢复</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="md3-icon-btn shrink-0"
                        style={{ width: 30, height: 30 }}
                        aria-label="移到垃圾邮件"
                        data-aura-tip="移到垃圾邮件"
                        onClick={() => void handleMove(detail, 'junk')}
                      >
                        <ShieldAlert size={14} />
                      </button>
                    )}
                    <button
                      type="button"
                      className={currentIsTrash ? 'md3-btn md3-btn-outlined shrink-0' : 'md3-icon-btn shrink-0'}
                      style={
                        currentIsTrash
                          ? {
                              minHeight: 30,
                              padding: '0 10px',
                              fontSize: 11.5,
                              color: 'var(--md-sys-color-error)',
                              borderColor: 'color-mix(in srgb, var(--md-sys-color-error) 45%, transparent)',
                            }
                          : { width: 30, height: 30, color: 'var(--md-sys-color-error)' }
                      }
                      title={currentIsTrash ? '彻底删除' : '移到垃圾箱'}
                      onClick={() => {
                        if (currentIsTrash) void handleDeletePermanent(detail);
                        else void handleMove(detail, 'trash');
                      }}
                    >
                      <Trash2 size={13} />
                      {currentIsTrash && (
                        <span>
                          {confirmPermanent === `${detail.accountId}:${detail.uid}`
                            ? '确认删除'
                            : '彻底删除'}
                        </span>
                      )}
                    </button>
                  </div>

                  {detail.htmlBody && (
                    <div className="md3-segmented shrink-0">
                      {(['html', 'text'] as const).map((id) => {
                        const active = readFormat === id;
                        return (
                          <button
                            key={id}
                            type="button"
                            aria-pressed={active}
                            style={{ height: 26, minWidth: 50, fontSize: 11.5, padding: '0 10px' }}
                            onClick={() => setReadFormat(id)}
                          >
                            {active && (
                              <SharedPill layoutId="mail-read-format-pill" className="md3-segment-pill" />
                            )}
                            <span className="relative z-10 inline-flex items-center gap-1">
                              {active && <Check size={11} strokeWidth={2.75} />}
                              {id === 'html' ? 'HTML' : '纯文本'}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                <ScrollArea key={detail.accountId + ':' + detail.uid + ':' + selection.mailbox} className={'mail-detail-scroll' + scrollTone} contentClassName="mail-detail-inner" trackInset={6}>
                  <div className="flex items-start justify-between gap-3">
                    <h2 className="text-[17px] font-bold leading-snug selectable">{detail.subject}</h2>
                    {activeAccountLabel(detail.accountId) && (
                      <span
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold shrink-0"
                        style={{ background: 'var(--md-sys-color-surface-container-highest)' }}
                      >
                        <i
                          className="mail-acc-dot"
                          style={{ background: activeAccountColor(detail.accountId) }}
                        />
                        {activeAccountLabel(detail.accountId)}
                      </span>
                    )}
                  </div>

                  <div
                    className="flex items-center gap-3 px-3.5 py-2.5 rounded-2xl"
                    style={{ background: 'var(--mail-tile, var(--md-sys-color-surface-container-low))' }}
                  >
                    <div
                      className="w-9 h-9 rounded-full flex items-center justify-center text-[13.5px] font-bold shrink-0"
                      style={{
                        background: 'var(--md-sys-color-primary-container)',
                        color: 'var(--md-sys-color-on-primary-container)',
                      }}
                    >
                      {(detail.fromName || '?').slice(0, 1).toUpperCase()}
                    </div>
                    <div className="min-w-0 flex-1 text-[12px]">
                      <div className="truncate selectable">
                        <strong className="font-semibold">{detail.fromName}</strong>
                        {detail.fromEmail && (
                          <span className="md3-muted ml-1">&lt;{detail.fromEmail}&gt;</span>
                        )}
                      </div>
                      {detail.to && (
                        <div className="truncate md3-muted selectable">收件人：{detail.to}</div>
                      )}
                    </div>
                    <time className="text-[11.5px] md3-muted shrink-0">
                      {formatMailTime(detail.dateTs)}
                    </time>
                  </div>

                  {detail.attachments.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {detail.attachments.map((att, idx) => (
                        <span
                          key={`${att.name}-${idx}`}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[11.5px]"
                          style={{ background: 'var(--md-sys-color-surface-container-high)' }}
                        >
                          <Paperclip size={12} />
                          <span>{att.name}</span>
                          <span className="md3-muted">{formatAttachmentSize(att.size)}</span>
                        </span>
                      ))}
                    </div>
                  )}

                  {readFormat === 'html' && detail.htmlBody ? (
                    <iframe
                      ref={iframeRef}
                      title="邮件正文"
                      sandbox="allow-same-origin"
                      className="mail-html-frame"
                      style={{ height: iframeHeight }}
                      srcDoc={buildSafeHtmlDoc(detail.htmlBody)}
                      onLoad={handleHtmlLoad}
                    />
                  ) : (
                    <div
                      className="rounded-2xl p-4 mail-text-body"
                      style={{ background: 'var(--mail-tile, var(--md-sys-color-surface-container-low))' }}
                    >
                      {plainSegments.map((seg, i) =>
                        seg.kind === 'link' ? (
                          <a
                            key={i}
                            href={seg.href}
                            className="mail-text-link"
                            data-aura-tip={seg.href}
                            onClick={(e) => {
                              e.preventDefault();
                              void openMailExternalUrl(seg.href);
                            }}
                          >
                            {seg.text}
                          </a>
                        ) : (
                          <React.Fragment key={i}>{seg.text}</React.Fragment>
                        ),
                      )}
                    </div>
                  )}
                </ScrollArea>
              </>
            ) : null}
          </main>
        </div>
      )}

      {snackbar && <div className="md3-snackbar mail-snackbar">{snackbar}</div>}
      {embedded && discard && (
        <div className="absolute inset-0 z-50 grid place-items-center md3-scrim">
          <div className="md3-dialog p-5" role="alertdialog" aria-label="放弃未发送的邮件？">
            <h3 className="font-semibold">放弃未发送的邮件？</h3>
            <div className="mt-5 flex justify-end gap-2">
              <button className="md3-btn md3-btn-text" autoFocus onClick={() => setDiscard(false)}>继续编辑</button>
              <button className="md3-btn md3-btn-filled" onClick={() => { allowed.current = true; embedded.close(); }}>放弃</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
  return embedded ? shell : (
    <TooltipProvider workAreaWidth={winSize.w} workAreaHeight={winSize.h}>{shell}</TooltipProvider>
  );
}
