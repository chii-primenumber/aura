import { AuraSelect } from './AuraSelect';
import React, { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import {
  AlertCircle,
  Bell,
  CheckCircle2,
  Eye,
  EyeOff,
  Mail,
  MailOpen,
  Paperclip,
  Reply,
  Send,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import {
  MAIL_PRESETS,
  detectMailPreset,
  formatAttachmentSize,
  formatMailTime,
  type MailSecurity,
} from '../widgets/mailPresets';
import {
  deleteMailAccount,
  getMailAccount,
  markMailSeen,
  readMailMessage,
  saveMailAccount,
  sendMailMessage,
  testMailAccount,
  testMailNotification,
  type MailAuthMode,
  type MailDetail,
  type MailTestResult,
  type SaveMailAccountInput,
} from '../widgets/mailStore';
import { ScrollArea } from './ScrollArea';

export type MailModalMode = 'inbox' | 'setup' | 'read' | 'compose';

export interface MailModalProps {
  accountId: string;
  initialMode: MailModalMode;
  initialUid?: number;
  onClose: () => void;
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

export function MailModal({ accountId, initialMode, initialUid, onClose }: MailModalProps) {
  const [mode, setMode] = useState<MailModalMode>(initialMode === 'inbox' ? 'setup' : initialMode);
  const [form, setForm] = useState<SaveMailAccountInput>(EMPTY_FORM);
  const [presetId, setPresetId] = useState<string>('qq');
  const [hasExistingPassword, setHasExistingPassword] = useState(false);
  const [hasExistingOAuth, setHasExistingOAuth] = useState(false);
  const [configured, setConfigured] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<MailTestResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Read state
  const [detail, setDetail] = useState<MailDetail | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [viewHtml, setViewHtml] = useState(false);

  // Compose state
  const [to, setTo] = useState('');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [inReplyTo, setInReplyTo] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLOptionElement) return;
      if (e.key === 'Escape' && !e.isComposing) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    let stopped = false;
    if (mode === 'setup') {
      void getMailAccount(accountId).then((acc) => {
        if (stopped || !acc.configured) return;
        setConfigured(true);
        setHasExistingPassword(acc.hasPassword);
        setHasExistingOAuth(!!acc.hasOAuth);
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
        const detected = detectMailPreset(acc.email);
        setPresetId(detected?.id ?? 'custom');
      });
    }
    return () => {
      stopped = true;
    };
  }, [accountId, mode]);

  useEffect(() => {
    let stopped = false;
    if (mode === 'read' && initialUid != null) {
      setLoadingDetail(true);
      setError(null);
      setViewHtml(false);
      void readMailMessage(accountId, initialUid)
        .then((d) => {
          if (!stopped) setDetail(d);
        })
        .catch((e) => {
          if (!stopped) setError(String(e));
        })
        .finally(() => {
          if (!stopped) setLoadingDetail(false);
        });
    }
    return () => {
      stopped = true;
    };
  }, [accountId, mode, initialUid]);

  const isGmailForm =
    presetId === 'gmail' ||
    /@(gmail|googlemail)\.com$/i.test(form.email.trim()) ||
    form.imapHost.trim().toLowerCase() === 'imap.gmail.com';
  const activeAuthMode: MailAuthMode =
    isGmailForm && hasExistingOAuth && form.authMode === 'google_oauth'
      ? 'google_oauth'
      : 'password';

  const applyPreset = (id: string) => {
    setPresetId(id);
    const preset = MAIL_PRESETS.find((p) => p.id === id);
    if (!preset || id === 'custom') return;
    setForm((prev) => ({
      ...prev,
      authMode: id === 'gmail' ? prev.authMode ?? 'password' : 'password',
      imapHost: preset.imapHost,
      imapPort: preset.imapPort,
      imapSecurity: preset.imapSecurity,
      smtpHost: preset.smtpHost,
      smtpPort: preset.smtpPort,
      smtpSecurity: preset.smtpSecurity,
    }));
  };

  const handleEmailChange = (email: string) => {
    setForm((prev) => {
      const detected = detectMailPreset(email);
      if (detected) {
        setPresetId(detected.id);
        return {
          ...prev,
          email,
          imapHost: detected.imapHost,
          imapPort: detected.imapPort,
          imapSecurity: detected.imapSecurity,
          smtpHost: detected.smtpHost,
          smtpPort: detected.smtpPort,
          smtpSecurity: detected.smtpSecurity,
        };
      }
      return { ...prev, email };
    });
  };

  const handleTest = async () => {
    setTesting(true);
    setError(null);
    setTestResult(null);
    try {
      const res = await testMailAccount(accountId === 'all' ? null : accountId, {
        ...form,
        authMode: activeAuthMode,
      });
      setTestResult(res);
    } catch (e) {
      setError(String(e));
    } finally {
      setTesting(false);
    }
  };

  const handleSave = async () => {
    setBusy(true);
    setError(null);
    try {
      await saveMailAccount(accountId === 'all' ? null : accountId, {
        ...form,
        authMode: activeAuthMode,
      });
      onClose();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    setBusy(true);
    setError(null);
    try {
      await deleteMailAccount(accountId);
      onClose();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };

  const handleReply = () => {
    if (!detail) return;
    setTo(detail.fromEmail);
    setSubject(detail.subject.toLowerCase().startsWith('re:') ? detail.subject : `Re: ${detail.subject}`);
    setInReplyTo(detail.messageId || null);
    setBody('');
    setError(null);
    setMode('compose');
  };

  const handleToggleSeen = async () => {
    if (!detail) return;
    const next = !detail.seen;
    try {
      await markMailSeen(accountId, detail.uid, next);
      setDetail({ ...detail, seen: next });
    } catch (e) {
      setError(String(e));
    }
  };

  const handleSend = async () => {
    if (!to.trim()) {
      setError('请填写收件人');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await sendMailMessage(accountId, { to: to.trim(), subject: subject.trim(), body, inReplyTo });
      onClose();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };

  const title = mode === 'setup' ? '邮箱配置' : mode === 'compose' ? '写邮件' : detail?.subject || '阅读邮件';

  return (
    <motion.div
      data-overlay="MailModal"
      className="md3-scrim fixed inset-0 z-[86] grid place-items-center"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.14 }}
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="utility-editor md3-dialog flex max-h-[88vh] w-[min(560px,94vw)] flex-col gap-4 p-6"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="md3-icon-badge shrink-0" aria-hidden>
              {mode === 'compose' ? <Send size={17} /> : <Mail size={17} />}
            </span>
            <h2 className="truncate text-lg font-semibold">{title}</h2>
          </div>
          <button type="button" className="md3-icon-btn shrink-0" aria-label="关闭" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        {error && (
          <div
            role="alert"
            className="flex items-center gap-2 rounded-2xl px-3.5 py-2.5 text-xs font-medium"
            style={{
              background: 'var(--md-sys-color-error-container)',
              color: 'var(--md-sys-color-on-error-container)',
            }}
          >
            <AlertCircle size={15} className="shrink-0" />
            <span className="min-w-0 break-all">{error}</span>
          </div>
        )}

        {mode === 'setup' && (
          <ScrollArea className="min-h-0 flex-1" contentClassName="flex flex-col gap-3 pr-4" trackInset={6}>
            <div className="flex flex-wrap gap-1.5">
              {MAIL_PRESETS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => applyPreset(p.id)}
                  className={`md3-chip px-3 py-1 text-xs font-medium ${
                    presetId === p.id ? 'md3-chip-active' : ''
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <label className="flex flex-col gap-1 text-xs font-medium">
                <span className="md3-muted">邮箱地址</span>
                <input
                  type="email"
                  aria-label="邮箱地址"
                  placeholder="name@qq.com"
                  value={form.email}
                  onChange={(e) => handleEmailChange(e.target.value)}
                />
              </label>
              <label className="flex flex-col gap-1 text-xs font-medium">
                <span className="md3-muted">发件人名称</span>
                <input
                  type="text"
                  aria-label="发件人名称"
                  placeholder="可选"
                  value={form.displayName}
                  onChange={(e) => setForm((p) => ({ ...p, displayName: e.target.value }))}
                />
              </label>
            </div>

            {isGmailForm && hasExistingOAuth && (
              <div className="flex flex-col gap-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium md3-muted">认证方式</span>
                  <div className="flex gap-1.5">
                    {(
                      [
                        ['password', 'IMAP 密码（优先）'],
                        ['google_oauth', 'Google 免密码'],
                      ] as const
                    ).map(([modeId, label]) => (
                      <button
                        key={modeId}
                        type="button"
                        onClick={() => setForm((p) => ({ ...p, authMode: modeId }))}
                        className={`md3-chip px-3 py-1 text-xs font-medium ${
                          activeAuthMode === modeId ? 'md3-chip-active' : ''
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
                {activeAuthMode === 'google_oauth' && (
                  <div className="flex items-center gap-2 rounded-2xl bg-[var(--md-sys-color-surface-container-highest)] px-3.5 py-2.5 text-xs font-medium">
                    <CheckCircle2 size={15} style={{ color: 'var(--md-sys-color-primary)' }} />
                    <span>已通过 Google 账号免密码授权</span>
                  </div>
                )}
              </div>
            )}

            {activeAuthMode === 'password' && (
              <label className="flex flex-col gap-1 text-xs font-medium">
                <span className="md3-muted flex items-center gap-1">
                  <ShieldCheck size={12} />
                  授权码 / 密码{hasExistingPassword && !form.password ? '（已加密保存，留空不修改）' : ''}
                </span>
                <div className="relative flex items-center">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    aria-label="授权码或密码"
                    className="w-full pr-10"
                    placeholder={hasExistingPassword ? '••••••••' : '输入 IMAP/SMTP 授权码'}
                    value={form.password}
                    onChange={(e) => setForm((p) => ({ ...p, password: e.target.value }))}
                  />
                  <button
                    type="button"
                    aria-label={showPassword ? '隐藏密码' : '显示密码'}
                    className="md3-icon-btn absolute right-1"
                    onClick={() => setShowPassword((v) => !v)}
                  >
                    {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                  </button>
                </div>
              </label>
            )}

            <div className="grid grid-cols-[1fr_76px_96px] gap-2">
              <label className="flex flex-col gap-1 text-xs font-medium">
                <span className="md3-muted">IMAP 服务器</span>
                <input
                  type="text"
                  aria-label="IMAP 服务器"
                  value={form.imapHost}
                  onChange={(e) => {
                    setPresetId('custom');
                    setForm((p) => ({ ...p, imapHost: e.target.value }));
                  }}
                />
              </label>
              <label className="flex flex-col gap-1 text-xs font-medium">
                <span className="md3-muted">端口</span>
                <input
                  type="number"
                  aria-label="IMAP 端口"
                  value={form.imapPort}
                  onChange={(e) => setForm((p) => ({ ...p, imapPort: Number(e.target.value) || 0 }))}
                />
              </label>
              <label className="flex flex-col gap-1 text-xs font-medium">
                <span className="md3-muted">加密</span>
                <AuraSelect
                  aria-label="IMAP 加密"
                  value={form.imapSecurity}
                  onValueChange={(nextValue) =>
                    setForm((p) => ({ ...p, imapSecurity: nextValue as MailSecurity }))
                  }
                  className="h-[41px] rounded-[14px] bg-[var(--md-sys-color-surface-container-highest)] px-2.5 text-sm text-[var(--md-sys-color-on-surface)]"
                >
                  <option value="tls">SSL/TLS</option>
                  <option value="starttls">STARTTLS</option>
                </AuraSelect>
              </label>
            </div>

            <div className="grid grid-cols-[1fr_76px_96px] gap-2">
              <label className="flex flex-col gap-1 text-xs font-medium">
                <span className="md3-muted">SMTP 服务器</span>
                <input
                  type="text"
                  aria-label="SMTP 服务器"
                  value={form.smtpHost}
                  onChange={(e) => {
                    setPresetId('custom');
                    setForm((p) => ({ ...p, smtpHost: e.target.value }));
                  }}
                />
              </label>
              <label className="flex flex-col gap-1 text-xs font-medium">
                <span className="md3-muted">端口</span>
                <input
                  type="number"
                  aria-label="SMTP 端口"
                  value={form.smtpPort}
                  onChange={(e) => setForm((p) => ({ ...p, smtpPort: Number(e.target.value) || 0 }))}
                />
              </label>
              <label className="flex flex-col gap-1 text-xs font-medium">
                <span className="md3-muted">加密</span>
                <AuraSelect
                  aria-label="SMTP 加密"
                  value={form.smtpSecurity}
                  onValueChange={(nextValue) =>
                    setForm((p) => ({ ...p, smtpSecurity: nextValue as MailSecurity }))
                  }
                  className="h-[41px] rounded-[14px] bg-[var(--md-sys-color-surface-container-highest)] px-2.5 text-sm text-[var(--md-sys-color-on-surface)]"
                >
                  <option value="tls">SSL/TLS</option>
                  <option value="starttls">STARTTLS</option>
                </AuraSelect>
              </label>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                role="switch"
                aria-checked={form.notify}
                onClick={() => setForm((p) => ({ ...p, notify: !p.notify }))}
                className="flex flex-1 items-center justify-between rounded-2xl bg-[var(--md-sys-color-surface-container-highest)] px-4 py-2.5 text-sm font-medium"
              >
                <span>实时新邮件通知</span>
                <span className={'md3-switch' + (form.notify ? ' md3-switch-on' : '')} aria-hidden>
                  <span className="md3-switch-thumb" />
                </span>
              </button>
              <button
                type="button"
                className="md3-btn md3-btn-tonal inline-flex items-center gap-1.5 whitespace-nowrap"
                onClick={() => void testMailNotification()}
              >
                <Bell size={14} />
                <span>试弹通知</span>
              </button>
            </div>

            {testResult && (
              <div
                className="flex items-center gap-2 rounded-2xl px-3.5 py-2 text-xs font-medium"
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
                  <CheckCircle2 size={15} />
                ) : (
                  <AlertCircle size={15} />
                )}
                <span>{testResult.message}</span>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
              {configured && (
                <button
                  type="button"
                  disabled={busy}
                  className="md3-btn md3-btn-text mr-auto inline-flex items-center gap-1 text-[var(--md-sys-color-error)]"
                  onClick={() => void handleDelete()}
                >
                  <Trash2 size={14} />
                  <span>移除账号</span>
                </button>
              )}
              <button
                type="button"
                disabled={testing || busy}
                className="md3-btn md3-btn-tonal"
                onClick={() => void handleTest()}
              >
                {testing ? '测试中…' : '测试连接'}
              </button>
              <button type="button" className="md3-btn md3-btn-text" onClick={onClose}>
                取消
              </button>
              <button
                type="button"
                disabled={busy}
                className="md3-btn md3-btn-filled"
                onClick={() => void handleSave()}
              >
                {busy ? '保存中…' : '保存并同步'}
              </button>
            </div>
          </ScrollArea>
        )}

        {mode === 'read' && (
          <div className="flex min-h-0 flex-1 flex-col gap-3">
            {loadingDetail ? (
              <div className="py-10 text-center text-sm md3-muted">正在读取邮件…</div>
            ) : detail ? (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-[var(--md-sys-color-surface-container-highest)] px-4 py-2.5 text-xs">
                  <div className="min-w-0">
                    <div className="truncate font-semibold">
                      {detail.fromName}
                      {detail.fromEmail && detail.fromEmail !== detail.fromName && (
                        <span className="ml-1 font-normal md3-muted">&lt;{detail.fromEmail}&gt;</span>
                      )}
                    </div>
                    {detail.to && <div className="truncate md3-muted">收件人：{detail.to}</div>}
                  </div>
                  <div className="flex shrink-0 items-center gap-2 md3-muted">
                    <span>{formatMailTime(detail.dateTs)}</span>
                    {detail.htmlBody && (
                      <button
                        type="button"
                        className="md3-chip px-2.5 py-0.5 text-[11px] font-medium"
                        onClick={() => setViewHtml((v) => !v)}
                      >
                        {viewHtml ? '纯文本' : 'HTML'}
                      </button>
                    )}
                  </div>
                </div>

                {detail.attachments.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {detail.attachments.map((att, i) => (
                      <span
                        key={i}
                        className="inline-flex items-center gap-1 rounded-full bg-[var(--md-sys-color-surface-container-highest)] px-2.5 py-1 text-[11px]"
                      >
                        <Paperclip size={12} />
                        <span className="max-w-[180px] truncate">{att.name}</span>
                        <span className="md3-muted">{formatAttachmentSize(att.size)}</span>
                      </span>
                    ))}
                  </div>
                )}

                {viewHtml && detail.htmlBody ? (
                  <iframe
                    title="邮件 HTML 正文"
                    sandbox=""
                    srcDoc={detail.htmlBody}
                    className="h-72 w-full rounded-2xl bg-white"
                  />
                ) : (
                  <ScrollArea
                    className="max-h-72 min-h-[160px] rounded-2xl bg-[var(--md-sys-color-surface-container-highest)]"
                    viewportClassName="max-h-72"
                    contentClassName="whitespace-pre-wrap break-words p-4 pr-5 text-sm leading-relaxed"
                    trackInset={6}
                  >
                    {detail.textBody || '(无正文)'}
                  </ScrollArea>
                )}

                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    className="md3-btn md3-btn-tonal mr-auto inline-flex items-center gap-1.5"
                    onClick={() => void handleToggleSeen()}
                  >
                    {detail.seen ? <Mail size={14} /> : <MailOpen size={14} />}
                    <span>{detail.seen ? '标为未读' : '标为已读'}</span>
                  </button>
                  <button type="button" className="md3-btn md3-btn-text" onClick={onClose}>
                    关闭
                  </button>
                  <button
                    type="button"
                    className="md3-btn md3-btn-filled inline-flex items-center gap-1.5"
                    onClick={handleReply}
                  >
                    <Reply size={14} />
                    <span>回复</span>
                  </button>
                </div>
              </>
            ) : null}
          </div>
        )}

        {mode === 'compose' && (
          <div className="flex min-h-0 flex-col gap-3">
            <label className="flex flex-col gap-1 text-xs font-medium">
              <span className="md3-muted">收件人</span>
              <input
                type="text"
                aria-label="收件人"
                placeholder="多个地址用逗号分隔"
                value={to}
                onChange={(e) => setTo(e.target.value)}
              />
            </label>
            <label className="flex flex-col gap-1 text-xs font-medium">
              <span className="md3-muted">主题</span>
              <input
                type="text"
                aria-label="主题"
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
              />
            </label>
            <ScrollArea className="aura-text-editor h-48" contentClassName="min-h-full flex flex-col">
            <textarea
              aria-label="邮件正文"
              className="resize-none leading-6"
              placeholder="输入正文…"
              value={body}
              onChange={(e) => setBody(e.target.value)}
            />
          </ScrollArea>
            <div className="flex items-center justify-end gap-2">
              <button type="button" className="md3-btn md3-btn-text" onClick={onClose}>
                取消
              </button>
              <button
                type="button"
                disabled={busy}
                className="md3-btn md3-btn-filled inline-flex items-center gap-1.5"
                onClick={() => void handleSend()}
              >
                <Send size={14} />
                <span>{busy ? '发送中…' : '发送'}</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </motion.div>
  );
}
