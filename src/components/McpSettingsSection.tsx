import React, { useCallback, useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Check,
  ChevronDown,
  Copy,
  KeyRound,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import type {
  McpClientConfigSnippet,
  McpClientPublic,
  McpScopePermission,
  McpStatusSnapshot,
} from '../types';
import {
  mcpCreateClient,
  mcpDeleteClient,
  mcpGetClientConfig,
  mcpGetStatus,
  mcpRotateClientToken,
  mcpSetServerConfig,
  mcpUpdateClient,
} from '../bridge/mcp';
import { SharedPill } from '../motion/primitives';
import { EASINGS, SPRINGS } from '../motion/tokens';
import { ScrollArea } from './ScrollArea';

const CLIENT_PRESETS = [
  { type: 'codex', label: 'Codex' },
  { type: 'antigravity', label: 'Antigravity' },
  { type: 'claude-code', label: 'Claude Code' },
  { type: 'deepseek-harness', label: 'DeepSeek' },
  { type: 'custom', label: '自定义' },
] as const;

const CONFIG_FORMATS = [
  { id: 'codex', label: 'Codex' },
  { id: 'antigravity', label: 'Antigravity' },
  { id: 'claude-code', label: 'Claude Code' },
  { id: 'deepseek-harness', label: 'DeepSeek' },
] as const;

const PERM_LABELS: Record<McpScopePermission, string> = {
  none: '关闭',
  read: '只读',
  write: '读写',
};

function countActiveScopes(client: McpClientPublic): number {
  return Object.values(client.permissions).filter((p) => p !== 'none').length;
}

export const McpSettingsSection: React.FC = () => {
  const [status, setStatus] = useState<McpStatusSnapshot | null>(null);
  const [portDraft, setPortDraft] = useState('27183');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [formatByClient, setFormatByClient] = useState<Record<string, string>>({});
  const [transportByClient, setTransportByClient] = useState<Record<string, 'http' | 'stdio'>>({});
  const [snippetByClient, setSnippetByClient] = useState<Record<string, McpClientConfigSnippet>>({});
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const refresh = useCallback(async () => {
    try {
      const next = await mcpGetStatus();
      setStatus(next);
      setPortDraft(String(next.port));
      setErr('');
    } catch (e) {
      setErr(String(e));
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const loadSnippet = useCallback(async (clientId: string, format: string, transport: 'http' | 'stdio') => {
    try {
      const snip = await mcpGetClientConfig(clientId, format, transport);
      setSnippetByClient((prev) => ({ ...prev, [clientId]: snip }));
    } catch (e) {
      setErr(String(e));
    }
  }, []);

  useEffect(() => {
    if (!expandedId || !status) return;
    const client = status.clients.find((c) => c.id === expandedId);
    if (!client) return;
    const fmt = formatByClient[expandedId] ?? (client.clientType === 'custom' ? 'claude-code' : client.clientType);
    const trans = transportByClient[expandedId] ?? (fmt === 'antigravity' ? 'stdio' : 'http');
    void loadSnippet(expandedId, fmt, trans);
  }, [expandedId, formatByClient, transportByClient, status?.port, status?.clients.length, loadSnippet]);

  const applyServer = async (patch: Partial<{ enabled: boolean; port: number; confirmSensitive: boolean }>) => {
    if (!status) return;
    setBusy(true);
    setErr('');
    try {
      const next = await mcpSetServerConfig({
        enabled: patch.enabled ?? status.enabled,
        port: patch.port ?? status.port,
        confirmSensitive: patch.confirmSensitive ?? status.confirmSensitive,
        confirmTimeoutSecs: status.confirmTimeoutSecs,
      });
      setStatus(next);
      setPortDraft(String(next.port));
    } catch (e) {
      setErr(String(e));
    } finally {
      setBusy(false);
    }
  };

  const handleAddClient = async (type: string, label: string) => {
    setBusy(true);
    setErr('');
    try {
      const created = await mcpCreateClient(label, type);
      setStatus(created.status);
      const id = created.client.id;
      const defaultFmt = type === 'custom' ? 'claude-code' : type;
      const defaultTrans: 'http' | 'stdio' = type === 'antigravity' ? 'stdio' : 'http';
      setFormatByClient((p) => ({ ...p, [id]: defaultFmt }));
      setTransportByClient((p) => ({ ...p, [id]: defaultTrans }));
      setExpandedId(id);
      await loadSnippet(id, defaultFmt, defaultTrans);
    } catch (e) {
      setErr(String(e));
    } finally {
      setBusy(false);
    }
  };

  const handleUpdateClient = async (
    clientId: string,
    patch: Parameters<typeof mcpUpdateClient>[0] extends infer T ? Omit<T, 'clientId'> : never,
  ) => {
    setBusy(true);
    setErr('');
    try {
      const next = await mcpUpdateClient({ clientId, ...patch });
      setStatus(next);
    } catch (e) {
      setErr(String(e));
    } finally {
      setBusy(false);
    }
  };

  const handleRotate = async (clientId: string) => {
    setBusy(true);
    setErr('');
    try {
      const next = await mcpRotateClientToken(clientId);
      setStatus(next);
      const client = next.clients.find((c) => c.id === clientId);
      const fmt = formatByClient[clientId] ?? (client?.clientType === 'custom' ? 'claude-code' : client?.clientType ?? 'codex');
      const trans = transportByClient[clientId] ?? 'http';
      await loadSnippet(clientId, fmt, trans);
    } catch (e) {
      setErr(String(e));
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (clientId: string) => {
    setBusy(true);
    setErr('');
    try {
      const next = await mcpDeleteClient(clientId);
      setStatus(next);
      if (expandedId === clientId) setExpandedId(null);
    } catch (e) {
      setErr(String(e));
    } finally {
      setBusy(false);
    }
  };

  const copyText = async (text: string, key: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey((cur) => (cur === key ? null : cur)), 1600);
    } catch {
      setErr('复制失败');
    }
  };

  const applyPresetPerms = (client: McpClientPublic, mode: 'readonly' | 'common' | 'none') => {
    if (!status) return;
    const next: Record<string, McpScopePermission> = {};
    for (const s of status.scopes) {
      if (mode === 'none') next[s.id] = 'none';
      else if (mode === 'readonly') next[s.id] = s.id === 'mail' ? 'none' : 'read';
      else next[s.id] = s.id === 'mail' ? 'read' : 'write';
    }
    void handleUpdateClient(client.id, { permissions: next });
  };

  const parsedPort = Number(portDraft);
  const portDirty = status && Number.isInteger(parsedPort) && parsedPort >= 1024 && parsedPort <= 65535 && parsedPort !== status.port;

  return (
    <div className="pref-group">
      <div className="flex items-center justify-between">
        <span className="pref-section-label">本地 MCP 服务</span>
        {status && (
          <span
            className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[10.5px] font-medium ${
              status.running
                ? 'bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)]'
                : 'bg-[var(--md-sys-color-surface-container-highest)] text-[var(--md-sys-color-on-surface-variant)]'
            }`}
          >
            <span
              className="h-1.5 w-1.5 rounded-full"
              style={{
                background: status.running ? 'var(--md-sys-color-primary)' : 'var(--md-sys-color-outline)',
              }}
            />
            {status.running ? `127.0.0.1:${status.port}` : '已关闭'}
          </span>
        )}
      </div>

      <section className="md3-card flex flex-col gap-2">
        <button
          type="button"
          role="switch"
          aria-checked={!!status?.enabled}
          disabled={busy || !status}
          className="pref-row pref-toggle"
          onClick={() => status && void applyServer({ enabled: !status.enabled })}
        >
          <span className="pref-label">启用本地 MCP</span>
          <span className="md3-switch" aria-hidden>
            <span className="md3-switch-thumb">
              {status?.enabled && <Check size={13} strokeWidth={3} />}
            </span>
          </span>
        </button>

        <button
          type="button"
          role="switch"
          aria-checked={!!status?.confirmSensitive}
          disabled={busy || !status}
          className="pref-row pref-toggle"
          onClick={() => status && void applyServer({ confirmSensitive: !status.confirmSensitive })}
        >
          <span className="pref-label inline-flex items-center gap-1.5">
            <ShieldCheck size={14} className="opacity-75" />
            敏感操作确认
          </span>
          <span className="md3-switch" aria-hidden>
            <span className="md3-switch-thumb">
              {status?.confirmSensitive && <Check size={13} strokeWidth={3} />}
            </span>
          </span>
        </button>

        <div className="pref-row">
          <span className="pref-label">本机端口</span>
          <div className="flex items-center gap-1.5">
            <input
              type="number"
              min={1024}
              max={65535}
              aria-label="MCP 端口"
              className="w-20 rounded-xl bg-[var(--md-sys-color-surface-container-highest)] px-2.5 py-1 text-right text-[12.5px] font-medium tabular-nums outline-none"
              value={portDraft}
              onChange={(e) => setPortDraft(e.target.value)}
            />
            {portDirty && (
              <button
                type="button"
                disabled={busy}
                className="md3-btn md3-btn-tonal px-2.5 py-1 text-[11.5px]"
                onClick={() => void applyServer({ port: parsedPort })}
              >
                应用
              </button>
            )}
          </div>
        </div>

        {(status?.lastError || err) && (
          <div role="alert" className="md3-error-banner text-[11.5px]">
            {status?.lastError || err}
          </div>
        )}

        <div className="flex flex-col gap-2 pt-1">
          <div className="flex flex-wrap gap-1.5">
            {CLIENT_PRESETS.map((p) => (
              <button
                key={p.type}
                type="button"
                disabled={busy || !status}
                className="md3-chip inline-flex items-center gap-1 px-2.5 py-1 text-[11.5px] font-medium"
                onClick={() => void handleAddClient(p.type, p.label)}
              >
                <Plus size={12} />
                <span>{p.label}</span>
              </button>
            ))}
          </div>

          {status && status.clients.length > 0 && (
            <div className="flex flex-col gap-1.5">
              {status.clients.map((client) => {
                const open = expandedId === client.id;
                const fmt =
                  formatByClient[client.id] ??
                  (client.clientType === 'custom' ? 'claude-code' : client.clientType);
                const trans =
                  transportByClient[client.id] ?? (fmt === 'antigravity' ? 'stdio' : 'http');
                const snip = snippetByClient[client.id];
                const activeCount = countActiveScopes(client);
                return (
                  <div
                    key={client.id}
                    className="overflow-hidden rounded-2xl bg-[var(--md-sys-color-surface-container-low)]"
                  >
                    <div className="flex items-center gap-2 px-3 py-2">
                      <button
                        type="button"
                        className="flex min-w-0 flex-1 items-center gap-2 text-left"
                        onClick={() => setExpandedId(open ? null : client.id)}
                      >
                        <KeyRound size={14} className="shrink-0 opacity-70" />
                        <span className="truncate text-[12.5px] font-medium">{client.name}</span>
                        <span className="rounded-full bg-[var(--md-sys-color-surface-container-highest)] px-1.5 py-0.5 text-[10px] tabular-nums text-[var(--md-sys-color-on-surface-variant)]">
                          {activeCount}/{status.scopes.length}
                        </span>
                        <ChevronDown
                          size={14}
                          className={`ml-auto shrink-0 opacity-60 transition-transform ${open ? 'rotate-180' : ''}`}
                        />
                      </button>
                      <button
                        type="button"
                        role="switch"
                        aria-label={`启用 ${client.name}`}
                        aria-checked={client.enabled}
                        disabled={busy}
                        onClick={() => void handleUpdateClient(client.id, { enabled: !client.enabled })}
                        className="pref-toggle flex items-center"
                      >
                        <span className="md3-switch scale-[0.82]" aria-hidden>
                          <span className="md3-switch-thumb">
                            {client.enabled && <Check size={13} strokeWidth={3} />}
                          </span>
                        </span>
                      </button>
                    </div>

                    <AnimatePresence initial={false}>
                      {open && (
                        <motion.div
                          initial={{ height: 0, opacity: 0 }}
                          animate={{ height: 'auto', opacity: 1 }}
                          exit={{ height: 0, opacity: 0 }}
                          transition={{ duration: 0.18, ease: EASINGS.optical }}
                          className="overflow-hidden border-t border-[var(--md-sys-color-outline-variant)]/40"
                        >
                          <div className="flex flex-col gap-2.5 p-3">
                            <div className="flex items-center justify-between gap-2 text-[11px]">
                              <code className="truncate font-mono opacity-75">{client.tokenPreview}</code>
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  disabled={busy}
                                  className="md3-btn md3-btn-text inline-flex items-center gap-1 px-2 py-1 text-[11px]"
                                  onClick={() => void handleRotate(client.id)}
                                >
                                  <RefreshCw size={11} />
                                  重置
                                </button>
                                <button
                                  type="button"
                                  disabled={busy}
                                  className="md3-btn md3-btn-text inline-flex items-center gap-1 px-2 py-1 text-[11px] text-[var(--md-sys-color-error)]"
                                  onClick={() => void handleDelete(client.id)}
                                >
                                  <Trash2 size={11} />
                                  删除
                                </button>
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center justify-between gap-1.5">
                              <div className="flex flex-wrap gap-1">
                                {CONFIG_FORMATS.map((f) => (
                                  <button
                                    key={f.id}
                                    type="button"
                                    className={`md3-chip px-2 py-0.5 text-[10.5px] font-medium ${fmt === f.id ? 'md3-chip-active' : ''}`}
                                    onClick={() => setFormatByClient((p) => ({ ...p, [client.id]: f.id }))}
                                  >
                                    {f.label}
                                  </button>
                                ))}
                              </div>
                              <div className="md3-segmented">
                                {(['http', 'stdio'] as const).map((t) => {
                                  const active = trans === t;
                                  return (
                                    <button
                                      key={t}
                                      type="button"
                                      aria-pressed={active}
                                      className="px-2 py-0.5 text-[10.5px]"
                                      onClick={() => setTransportByClient((p) => ({ ...p, [client.id]: t }))}
                                    >
                                      {active && (
                                        <SharedPill layoutId={`mcp-tr-${client.id}`} className="md3-segment-pill" />
                                      )}
                                      <span className="relative z-10 uppercase">{t}</span>
                                    </button>
                                  );
                                })}
                              </div>
                            </div>

                            {snip && (
                              <div className="flex flex-col gap-1.5">
                                <div className="flex items-center justify-between text-[10.5px] opacity-70">
                                  <span className="truncate font-mono">{snip.fileHint}</span>
                                  <motion.button
                                    type="button"
                                    whileTap={{ scale: 0.95 }}
                                    transition={SPRINGS.snappy}
                                    className="inline-flex items-center gap-1 rounded-full bg-[var(--md-sys-color-primary-container)] px-2.5 py-0.5 text-[10.5px] font-medium text-[var(--md-sys-color-on-primary-container)]"
                                    onClick={() => void copyText(snip.content, `cfg-${client.id}`)}
                                  >
                                    {copiedKey === `cfg-${client.id}` ? <Check size={11} /> : <Copy size={11} />}
                                    {copiedKey === `cfg-${client.id}` ? '已复制' : '复制配置'}
                                  </motion.button>
                                </div>
                                <ScrollArea
                                  className="max-h-36 rounded-xl bg-[var(--md-sys-color-surface-container-highest)]"
                                  viewportClassName="max-h-36"
                                  contentClassName="p-2.5 pr-4"
                                  trackInset={5}
                                >
                                  <pre className="m-0 whitespace-pre-wrap break-all font-mono text-[10.5px] leading-relaxed select-all">
                                    {snip.content}
                                  </pre>
                                </ScrollArea>
                                {snip.cliCommand && (
                                  <button
                                    type="button"
                                    className="flex items-center justify-between gap-2 rounded-xl bg-[var(--md-sys-color-surface-container-highest)] px-2.5 py-1.5 text-left font-mono text-[10px] opacity-85 hover:opacity-100"
                                    onClick={() => void copyText(snip.cliCommand!, `cli-${client.id}`)}
                                  >
                                    <span className="truncate">{snip.cliCommand}</span>
                                    {copiedKey === `cli-${client.id}` ? <Check size={11} className="shrink-0" /> : <Copy size={11} className="shrink-0" />}
                                  </button>
                                )}
                              </div>
                            )}

                            <div className="flex items-center justify-between pt-0.5">
                              <span className="text-[11px] font-medium opacity-75">模块权限</span>
                              <div className="flex gap-1">
                                {(
                                  [
                                    ['readonly', '仅只读'],
                                    ['common', '常用读写'],
                                    ['none', '全关'],
                                  ] as const
                                ).map(([m, label]) => (
                                  <button
                                    key={m}
                                    type="button"
                                    disabled={busy}
                                    className="md3-chip px-2 py-0.5 text-[10px] font-medium"
                                    onClick={() => applyPresetPerms(client, m)}
                                  >
                                    {label}
                                  </button>
                                ))}
                              </div>
                            </div>

                            <div className="flex flex-col gap-1">
                              {status.scopes.map((scope) => {
                                const currentPerm = client.permissions[scope.id] ?? 'none';
                                return (
                                  <div
                                    key={scope.id}
                                    className="flex items-center justify-between gap-2 rounded-xl px-1.5 py-1"
                                  >
                                    <span className="text-[11.5px] font-medium">{scope.name}</span>
                                    <div className="md3-segmented">
                                      {(['none', 'read', 'write'] as const).map((perm) => {
                                        const active = currentPerm === perm;
                                        return (
                                          <button
                                            key={perm}
                                            type="button"
                                            disabled={busy}
                                            aria-pressed={active}
                                            className="px-2 py-0.5 text-[10.5px]"
                                            onClick={() =>
                                              void handleUpdateClient(client.id, {
                                                permissions: {
                                                  ...client.permissions,
                                                  [scope.id]: perm,
                                                },
                                              })
                                            }
                                          >
                                            {active && (
                                              <SharedPill
                                                layoutId={`mcp-p-${client.id}-${scope.id}`}
                                                className="md3-segment-pill"
                                              />
                                            )}
                                            <span className="relative z-10">{PERM_LABELS[perm]}</span>
                                          </button>
                                        );
                                      })}
                                    </div>
                                  </div>
                                );
                              })}
                            </div>

                            <button
                              type="button"
                              role="switch"
                              aria-checked={client.requireConfirm}
                              disabled={busy}
                              className="pref-row pref-toggle pt-1"
                              onClick={() =>
                                void handleUpdateClient(client.id, {
                                  requireConfirm: !client.requireConfirm,
                                })
                              }
                            >
                              <span className="text-[11.5px] font-medium">敏感操作弹窗确认</span>
                              <span className="md3-switch scale-[0.82]" aria-hidden>
                                <span className="md3-switch-thumb">
                                  {client.requireConfirm && <Check size={13} strokeWidth={3} />}
                                </span>
                              </span>
                            </button>
                          </div>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>
    </div>
  );
};
