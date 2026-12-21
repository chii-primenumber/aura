import { extensionsOpenExternalUrl } from '../bridge/extensions';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Cloud, ExternalLink, AlertCircle,
  Archive,
  Bot,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CloudSun,
  Copy,
  Cpu,
  Eye,
  EyeOff,
  FolderPlus,
  LayoutGrid,
  ListTodo,
  Mail,
  Monitor,
  MonitorOff,
  Music,
  Palette,
  Plus,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  StickyNote,
  Terminal,
  X,
} from 'lucide-react';
import type {
  AppSettings,
  DesktopWidget,
  FolderWidget,
  McpClientConfigSnippet,
  McpScopePermission,
  McpStatusSnapshot,
  WidgetKind,
} from '../types';
import { deriveDynamicIconPalette, type Md3PalettePreview } from '../utils/md3Theme';
import { AuraBrandIcon } from './AuraBrandIcon';
import { folderCorners, materials, WallpaperGlass } from './WallpaperGlass';
import { ScrollArea } from './ScrollArea';
import { AutoHeight, SharedPill, SpringNumber } from '../motion/primitives';
import { EASINGS, SPRINGS } from '../motion/tokens';
import { MAIL_PRESETS, detectMailPreset } from '../widgets/mailPresets';
import {
  listMailAccounts,
  saveMailAccount,
  testMailAccount,
  type MailAccountPublic,
  type MailTestResult,
  type SaveMailAccountInput,
} from '../widgets/mailStore';
import {
  mcpCreateClient,
  mcpGetClientConfig,
  mcpGetStatus,
  mcpSetServerConfig,
  mcpUpdateClient,
} from '../bridge/mcp';

export interface OnboardingModalProps {
  settings: AppSettings;
  palette: Md3PalettePreview;
  folders: FolderWidget[];
  widgets: DesktopWidget[];
  onChangeSettings: (patch: Partial<AppSettings>) => void;
  onCreateFolder: (cols: number, rows: number) => void;
  onCreateFileCabinet: () => void;
  onCreateStyledWidget: (kind: WidgetKind, styleId: string, cols: number, rows: number) => void;
  onComplete: () => void;
}

const GoogleAccount = React.lazy(()=>import('./GoogleSyncSection'));
const mailHelp: Record<string,[string,string,string]> = {
  qq:['https://mail.qq.com/','进入设置 → 账号与安全 → 安全设置。','在 POP3/IMAP/SMTP 服务中开启 IMAP/SMTP，完成验证并生成授权码。'],
  '163':['https://mail.163.com/','打开设置 → POP3/SMTP/IMAP。','开启 IMAP/SMTP 服务，按提示验证手机并新增客户端授权密码。'],
  '126':['https://mail.126.com/','打开设置 → POP3/SMTP/IMAP。','开启 IMAP/SMTP 服务，验证手机并新增客户端授权密码。'],
  gmail:['https://myaccount.google.com/apppasswords','推荐返回 Google 页登录并开启 Gmail。','手动接入时先开启两步验证，再为 Aura 创建应用专用密码。部分账号不提供此选项。'],
  icloud:['https://account.apple.com/','登录 Apple 账户，进入登录和安全 → App 专用密码。','为 Aura 生成专用密码，填写完整的 iCloud 邮箱地址。'],
  outlook:['https://support.microsoft.com/zh-cn/outlook/pop-imap-and-smtp-settings-for-outlook-com','在 Outlook 网页版的邮件设置中确认 IMAP 已启用。','Outlook.com 要求现代身份验证。当前手动表单无法完成微软 OAuth 登录。'],
  aliyun:['https://mail.aliyun.com/','进入邮箱设置，查找客户端设置或账户安全。','启用 IMAP 和 SMTP，按账号要求生成三方客户端专用密码。'],
  custom:['','在邮箱服务商的账户安全页开启 IMAP 和 SMTP。','展开服务器设置，核对收发服务器、端口、加密方式和客户端密码。'],
};
const STEPS = [
  { id: 'appearance', label: '外观', icon: Palette },
  { id: 'desktop', label: '桌面', icon: Monitor },
  { id: 'workspace', label: '组件', icon: LayoutGrid },
  { id: 'google', label: 'Google', icon: Cloud },
  { id: 'mail', label: '邮箱', icon: Mail },
  { id: 'agent', label: 'Agent', icon: Bot },
] as const;

const QUICK_WIDGETS: ReadonlyArray<{
  kind: WidgetKind;
  styleId: string;
  cols: number;
  rows: number;
  name: string;
  sizeLabel: string;
  icon: React.ComponentType<{ size?: number }>;
}> = [
  { kind: 'weather-clock', styleId: 'bento-hero', cols: 4, rows: 2, name: '天气时钟', sizeLabel: '4×2', icon: CloudSun },
  { kind: 'calendar', styleId: 'month', cols: 3, rows: 3, name: '日历', sizeLabel: '3×3', icon: CalendarDays },
  { kind: 'todo', styleId: 'check', cols: 3, rows: 3, name: '待办清单', sizeLabel: '3×3', icon: ListTodo },
  { kind: 'memo', styleId: 'paper', cols: 3, rows: 3, name: '备忘录', sizeLabel: '3×3', icon: StickyNote },
  { kind: 'music', styleId: 'record', cols: 3, rows: 2, name: '音乐', sizeLabel: '3×2', icon: Music },
  { kind: 'resources', styleId: 'meters', cols: 3, rows: 2, name: '系统监控', sizeLabel: '3×2', icon: Cpu },
  { kind: 'controls', styleId: 'panel', cols: 4, rows: 2, name: '控制中心', sizeLabel: '4×2', icon: SlidersHorizontal },
  { kind: 'mail', styleId: 'inbox', cols: 4, rows: 3, name: '邮箱', sizeLabel: '4×3', icon: Mail },
];

const AGENT_PRESETS = [
  { type: 'codex', label: 'Codex', format: 'codex', defaultTransport: 'http' as const },
  { type: 'antigravity', label: 'Antigravity', format: 'antigravity', defaultTransport: 'stdio' as const },
  { type: 'deepseek-harness', label: 'DeepSeek Harness', format: 'deepseek-harness', defaultTransport: 'http' as const },
  { type: 'claude-code', label: 'Claude Code', format: 'claude-code', defaultTransport: 'http' as const },
  { type: 'custom', label: '其他 MCP', format: 'claude-code', defaultTransport: 'http' as const },
] as const;

const AGENT_PROMPT_EXAMPLES = [
  {
    id: 'organize',
    tag: '整理文件夹',
    prompt: '读取我当前的桌面项目，按办公、开发、娱乐分类创建大文件夹并自动归类收纳',
  },
  {
    id: 'widgets',
    tag: '创建小组件',
    prompt: '在桌面添加一个 4×2 经典双栏天气时钟和一个 3×3 待办清单小组件',
  },
  {
    id: 'theme',
    tag: '调整外观',
    prompt: '把 Aura 切换成液态玻璃深色外观，卡片圆角设为 26',
  },
  {
    id: 'mail-plan',
    tag: '邮件与日程',
    prompt: '检查今天的未读邮件，把需要跟进的事项写入 Aura 日历和待办清单',
  },
] as const;

function buildAgentSetupPrompt(agentLabel: string, snippet: McpClientConfigSnippet): string {
  const configSection = snippet.cliCommand
    ? `可直接运行命令接入（或将下方配置写入 ${snippet.fileHint}）：\n${snippet.cliCommand}\n\n配置内容：\n\`\`\`${snippet.language}\n${snippet.content.trim()}\n\`\`\``
    : `请将以下配置写入 ${snippet.fileHint}：\n\`\`\`${snippet.language}\n${snippet.content.trim()}\n\`\`\``;

  return [
    `我刚安装了桌面整理工具 Aura，并已开启本地 MCP 服务。请帮我把 Aura MCP 接入到 ${agentLabel}：`,
    '',
    configSection,
    '',
    '接入完成后，请调用 Aura MCP 工具查看我的桌面项目，按办公、开发、常用工具等分类整理桌面文件夹，并按我的桌面空间推荐添加天气时钟、日历或待办小组件。',
  ].join('\n');
}

const EMPTY_MAIL_FORM: SaveMailAccountInput = {
  email: '',
  displayName: '',
  senderName: '',
  username: '',
  password: '',
  imapHost: 'imap.qq.com',
  imapPort: 993,
  imapSecurity: 'tls',
  smtpHost: 'smtp.qq.com',
  smtpPort: 465,
  smtpSecurity: 'tls',
  mailbox: 'INBOX',
  notify: true,
};

const OnboardingModal: React.FC<OnboardingModalProps> = ({
  settings,
  palette,
  folders,
  widgets,
  onChangeSettings,
  onCreateFolder,
  onCreateFileCabinet,
  onCreateStyledWidget,
  onComplete,
}) => {
  const [step, setStep] = useState(0);
  const [direction, setDirection] = useState(1);

  // Step 2: Desktop integration state
  const [desktopIconsVisible, setDesktopIconsVisible] = useState(true);
  const [contextMenuEnabled, setContextMenuEnabled] = useState(false);
  const [desktopShortcutEnabled, setDesktopShortcutEnabled] = useState(false);
  const [desktopBusy, setDesktopBusy] = useState<string | null>(null);
  const [desktopError, setDesktopError] = useState('');

  // Step 4: Mail setup state
  const [mailAccounts, setMailAccounts] = useState<MailAccountPublic[]>([]);
  const [mailForm, setMailForm] = useState<SaveMailAccountInput>(EMPTY_MAIL_FORM);
  const [mailPresetId, setMailPresetId] = useState('qq');
  const [helpUrl, helpStart, helpCode]=mailHelp[mailPresetId]??mailHelp.custom;
  const [showHelp,setShowHelp]=useState(true);
  const [showMailPassword, setShowMailPassword] = useState(false);
  const [showServerFields, setShowServerFields] = useState(false);
  const [addMailWidgetOnSave, setAddMailWidgetOnSave] = useState(true);
  const [mailTesting, setMailTesting] = useState(false);
  const [mailSaving, setMailSaving] = useState(false);
  const [mailTestResult, setMailTestResult] = useState<MailTestResult | null>(null);
  const [mailNotice, setMailNotice] = useState('');
  const [mailError, setMailError] = useState('');

  // Step 5: Local Agent + MCP state
  const [agentChoice, setAgentChoice] = useState<'yes' | 'no' | null>(null);
  const [selectedAgent, setSelectedAgent] = useState<(typeof AGENT_PRESETS)[number]['type']>('codex');
  const [mcpTransport, setMcpTransport] = useState<'http' | 'stdio'>('http');
  const [mcpStatus, setMcpStatus] = useState<McpStatusSnapshot | null>(null);
  const [activeClientId, setActiveClientId] = useState<string | null>(null);
  const [mcpSnippet, setMcpSnippet] = useState<McpClientConfigSnippet | null>(null);
  const [showRawMcpConfig, setShowRawMcpConfig] = useState(false);
  const [mcpBusy, setMcpBusy] = useState(false);
  const [mcpError, setMcpError] = useState('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Load initial desktop flags once
  useEffect(() => {
    window.aura?.getDesktopIconsVisible?.().then(setDesktopIconsVisible).catch(() => {});
    window.aura?.getContextMenuRegistered?.().then(setContextMenuEnabled).catch(() => {});
    window.aura?.getDesktopShortcutExists?.().then(setDesktopShortcutEnabled).catch(() => {});
  }, []);

  // Load mail accounts when entering mail step
  useEffect(() => {
    if (step !== 4) return;
    void listMailAccounts()
      .then((list) => setMailAccounts(list.filter((a) => a.configured)))
      .catch(() => {});
  }, [step]);

  // Load MCP status when entering agent step
  useEffect(() => {
    if (step !== 5) return;
    void mcpGetStatus()
      .then((next) => {
        setMcpStatus(next);
        if (next.enabled && next.clients.length > 0 && agentChoice === null) {
          setAgentChoice('yes');
          const first = next.clients[0];
          setActiveClientId(first.id);
        }
      })
      .catch(() => {});
  }, [step]);

  const goToStep = useCallback((nextIndex: number) => {
    const clamped = Math.max(0, Math.min(STEPS.length - 1, nextIndex));
    setStep((prev) => {
      setDirection(clamped >= prev ? 1 : -1);
      return clamped;
    });
  }, []);

  const isToneDark =
    settings.glassTheme === 'dark' ||
    (settings.glassTheme === 'auto' &&
      typeof document !== 'undefined' &&
      document.documentElement.dataset.mdTone === 'dark');

  const brandIconPalette = useMemo(
    () => deriveDynamicIconPalette(palette.seed, isToneDark),
    [palette.seed, isToneDark],
  );

  const widgetCountByKind = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const w of widgets) {
      counts[w.kind] = (counts[w.kind] ?? 0) + 1;
    }
    return counts;
  }, [widgets]);

  const copyText = useCallback(async (text: string, key: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => {
        setCopiedKey((cur) => (cur === key ? null : cur));
      }, 1600);
    } catch {
      setMcpError('复制失败，请手动选中复制');
    }
  }, []);

  // Desktop toggles
  const toggleDesktopIcons = async () => {
    setDesktopBusy('icons');
    setDesktopError('');
    try {
      const next = !desktopIconsVisible;
      const ok = await window.aura.setDesktopIconsVisible(next);
      if (ok) setDesktopIconsVisible(next);
      else setDesktopError('无法切换系统桌面图标显示状态');
    } catch {
      setDesktopError('无法切换系统桌面图标显示状态');
    } finally {
      setDesktopBusy(null);
    }
  };

  const toggleContextMenu = async () => {
    setDesktopBusy('menu');
    setDesktopError('');
    try {
      const res = await window.aura.setContextMenuRegistered(!contextMenuEnabled);
      setContextMenuEnabled(res);
    } catch {
      setDesktopError('无法更新右键菜单注册状态');
    } finally {
      setDesktopBusy(null);
    }
  };

  const toggleDesktopShortcut = async () => {
    setDesktopBusy('shortcut');
    setDesktopError('');
    try {
      const res = await window.aura.setDesktopShortcut?.(!desktopShortcutEnabled);
      if (typeof res === 'boolean') setDesktopShortcutEnabled(res);
    } catch {
      setDesktopError('无法更新桌面快捷方式');
    } finally {
      setDesktopBusy(null);
    }
  };

  // Mail handlers
  const applyMailPreset = (id: string) => {
    if (mailPresetId!==id) {
      setMailForm(p=>({...p,password:''}));
      setShowMailPassword(false);setMailTestResult(null);setMailNotice('');setMailError('');
    }
    setMailPresetId(id);
    if (id === 'custom') {
      setShowServerFields(true);
      return;
    }
    const preset = MAIL_PRESETS.find((p) => p.id === id);
    if (!preset) return;
    setMailForm((prev) => ({
      ...prev,
      imapHost: preset.imapHost,
      imapPort: preset.imapPort,
      imapSecurity: preset.imapSecurity,
      smtpHost: preset.smtpHost,
      smtpPort: preset.smtpPort,
      smtpSecurity: preset.smtpSecurity,
    }));
  };

  const handleMailEmailChange = (email: string) => {
    setMailForm((prev) => {
      const detected = detectMailPreset(email);
      if (detected) {
        setMailPresetId(detected.id);
        return {
          ...prev,
          email,
          password:prev.imapHost===detected.imapHost?prev.password:'',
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

  const handleTestMail = async () => {
    setMailTesting(true);
    setMailError('');
    setMailNotice('');
    setMailTestResult(null);
    try {
      const res = await testMailAccount(null, mailForm);
      setMailTestResult(res);
    } catch (e) {
      setMailError(String(e));
    } finally {
      setMailTesting(false);
    }
  };

  const handleSaveMail = async () => {
    if (!mailForm.email.trim()) {
      setMailError('请先填写邮箱地址');
      return;
    }
    setMailSaving(true);
    setMailError('');
    setMailNotice('');
    try {
      const saved = await saveMailAccount(null, mailForm);
      const list = await listMailAccounts();
      setMailAccounts(list.filter((a) => a.configured));
      setMailForm((prev) => ({ ...prev, password: '' }));
      setMailTestResult(null);
      if (addMailWidgetOnSave && !widgets.some((w) => w.kind === 'mail')) {
        onCreateStyledWidget('mail', 'inbox', 4, 3);
      }
      setMailNotice(`已绑定 ${saved.email}`);
    } catch (e) {
      setMailError(String(e));
    } finally {
      setMailSaving(false);
    }
  };

  // Agent + MCP setup handler
  const setupAgentMcp = useCallback(
    async (agentType: (typeof AGENT_PRESETS)[number]['type'], transportOverride?: 'http' | 'stdio') => {
      const preset = AGENT_PRESETS.find((p) => p.type === agentType) ?? AGENT_PRESETS[0];
      const transport = transportOverride ?? preset.defaultTransport;
      setSelectedAgent(agentType);
      setMcpTransport(transport);
      setMcpBusy(true);
      setMcpError('');
      try {
        let current = await mcpGetStatus();
        if (!current.enabled) {
          current = await mcpSetServerConfig({
            enabled: true,
            port: current.port,
            confirmSensitive: true,
            confirmTimeoutSecs: current.confirmTimeoutSecs,
          });
        }
        let client = current.clients.find((c) => c.clientType === agentType);
        if (!client) {
          const created = await mcpCreateClient(preset.label, agentType);
          client = created.client;
          current = created.status;
          // Grant desktop/widget/planner write access + mail read access so natural-language creation works immediately.
          const recommended: Record<string, McpScopePermission> = {};
          for (const scope of current.scopes) {
            recommended[scope.id] = scope.id === 'mail' ? 'read' : 'write';
          }
          current = await mcpUpdateClient({
            clientId: client.id,
            enabled: true,
            permissions: recommended,
            requireConfirm: true,
          });
        } else if (!client.enabled) {
          current = await mcpUpdateClient({ clientId: client.id, enabled: true });
        }
        setMcpStatus(current);
        setActiveClientId(client.id);
        const snippet = await mcpGetClientConfig(client.id, preset.format, transport);
        setMcpSnippet(snippet);
      } catch (e) {
        setMcpError(String(e));
      } finally {
        setMcpBusy(false);
      }
    },
    [],
  );

  const handleSelectAgentYes = () => {
    setAgentChoice('yes');
    void setupAgentMcp(selectedAgent);
  };

  const handleSwitchTransport = async (nextTransport: 'http' | 'stdio') => {
    setMcpTransport(nextTransport);
    if (!activeClientId) {
      void setupAgentMcp(selectedAgent, nextTransport);
      return;
    }
    const preset = AGENT_PRESETS.find((p) => p.type === selectedAgent) ?? AGENT_PRESETS[0];
    setMcpBusy(true);
    setMcpError('');
    try {
      const snippet = await mcpGetClientConfig(activeClientId, preset.format, nextTransport);
      setMcpSnippet(snippet);
    } catch (e) {
      setMcpError(String(e));
    } finally {
      setMcpBusy(false);
    }
  };

  const renderSwitch = (label: string, checked: boolean, onClick: () => void, busy = false) => (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={busy}
      className="pref-row pref-toggle"
      onClick={onClick}
    >
      <span className="pref-label">{label}</span>
      <span className="md3-switch" aria-hidden>
        <span className="md3-switch-thumb">{checked && <Check size={13} strokeWidth={3} />}</span>
      </span>
    </button>
  );

  const cardRadiusPct = ((settings.cardRadius - 14) / (36 - 14)) * 100;

  return (
    <motion.div
      data-overlay="OnboardingModal"
      className="md3-scrim fixed inset-0 z-[88] grid place-items-center"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.18 }}
    >
      <motion.div
        className="md3-dialog onboarding-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="Aura 首次启动引导"
        onClick={(e) => e.stopPropagation()}
        initial={{ opacity: 0, scale: 0.95, y: 12 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.97, y: 6, transition: { duration: 0.14, ease: EASINGS.exit } }}
        transition={SPRINGS.smooth}
      >
        <header className="pref-header pb-2.5">
          <div className="pref-title-group">
            <AuraBrandIcon palette={brandIconPalette} size={34} className="shrink-0" />
            <div className="flex items-center gap-2.5">
              <h2 className="text-[18px] font-medium leading-tight tracking-tight">欢迎使用 Aura</h2>
              <span className="rounded-full bg-[var(--md-sys-color-secondary-container)] px-2.5 py-0.5 text-[11px] font-medium tabular-nums text-[var(--md-sys-color-on-secondary-container)]">
                {step + 1} / {STEPS.length}
              </span>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <div
              className="md3-palette-chip"
              title={`已从当前壁纸自动提取主色 ${palette.seed}`}
            >
              <Palette size={12} />
              <span className="md3-swatch" style={{ background: palette.primary }} />
              <span className="md3-swatch" style={{ background: palette.secondary }} />
              <span className="md3-swatch" style={{ background: palette.tertiary }} />
            </div>
            <button
              type="button"
              aria-label="关闭引导"
              className="md3-icon-btn"
              onClick={onComplete}
            >
              <X size={18} />
            </button>
          </div>
        </header>

        <nav className="px-5 pb-3" aria-label="引导步骤">
          <div className="onboarding-stepper">
            {STEPS.map((item, idx) => {
              const Icon = item.icon;
              const active = idx === step;
              const passed = idx < step;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-current={active ? 'step' : undefined}
                  className={`onboarding-step-btn ${active ? 'is-active' : ''}`}
                  onClick={() => goToStep(idx)}
                >
                  {active && (
                    <SharedPill layoutId="onboarding-step-pill" className="onboarding-step-pill" />
                  )}
                  <span className="relative z-10 inline-flex items-center gap-1.5">
                    {passed ? <Check size={13} strokeWidth={2.75} /> : <Icon size={13} />}
                    <span>{item.label}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </nav>

        <ScrollArea key={step} className="flex-auto min-h-0" contentClassName="onboarding-body" trackInset={8}>
          <AnimatePresence mode="wait" initial={false}>
            {step === 0 && (
              <motion.div
                key="step-appearance"
                initial={{ opacity: 0, x: direction * 18 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: direction * -18 }}
                transition={{ duration: 0.18, ease: EASINGS.optical }}
                className="flex flex-col gap-3.5"
              >
                <div className="pref-group">
                  <div className="pref-section-label">选择桌面材质</div>
                  <section className="md3-card">
                    <div className="material-picker" role="group" aria-label="文件夹材质">
                      {materials.map(([id, name]) => {
                        const active = (settings.material ?? 'liquid') === id;
                        const cornerCss = id === 'google' ? folderCorners(id, 18) : undefined;
                        return (
                          <motion.button
                            type="button"
                            key={id}
                            aria-pressed={active}
                            whileTap={{ scale: 0.96 }}
                            transition={SPRINGS.snappy}
                            onClick={() => onChangeSettings({ material: id })}
                          >
                            {active && (
                              <SharedPill layoutId="onb-material-ring" className="material-active-ring" />
                            )}
                            <span className="material-sample relative z-10" data-swatch={id}>
                              <WallpaperGlass
                                sample
                                x={0}
                                y={0}
                                settings={{ ...settings, material: id }}
                                radius={11}
                                borderRadiusCss={cornerCss}
                              />
                            </span>
                            <span className="relative z-10 font-medium">{name}</span>
                          </motion.button>
                        );
                      })}
                    </div>
                  </section>
                </div>

                <div className="pref-group">
                  <div className="pref-section-label">色调与交互</div>
                  <section className="md3-card">
                    <div className="pref-row">
                      <span className="pref-label">外观色调</span>
                      <div className="md3-segmented">
                        {(['light', 'dark', 'auto'] as const).map((id) => {
                          const active = settings.glassTheme === id;
                          return (
                            <button
                              key={id}
                              type="button"
                              aria-pressed={active}
                              onClick={() => onChangeSettings({ glassTheme: id })}
                            >
                              {active && (
                                <SharedPill layoutId="onb-theme-pill" className="md3-segment-pill" />
                              )}
                              <span className="relative z-10 inline-flex items-center gap-1">
                                {active && <Check size={12} strokeWidth={2.75} />}
                                {{ light: '浅色', dark: '深色', auto: '跟随系统' }[id]}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="pref-row">
                      <span className="pref-label">文件夹展开方式</span>
                      <div className="md3-segmented">
                        {(['hyperos', 'bubble'] as const).map((id) => {
                          const active = settings.expandMode === id;
                          return (
                            <button
                              key={id}
                              type="button"
                              aria-pressed={active}
                              onClick={() => onChangeSettings({ expandMode: id })}
                            >
                              {active && (
                                <SharedPill layoutId="onb-expand-pill" className="md3-segment-pill" />
                              )}
                              <span className="relative z-10 inline-flex items-center gap-1">
                                {active && <Check size={12} strokeWidth={2.75} />}
                                {id === 'hyperos' ? '全屏' : '浮窗'}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <label className="pref-row pref-slider">
                      <span className="pref-label">卡片圆角</span>
                      <input
                        type="range"
                        className="md3-slider"
                        aria-label="卡片圆角"
                        min={14}
                        max={36}
                        step={1}
                        value={settings.cardRadius}
                        style={{ '--pct': `${cardRadiusPct}%` } as React.CSSProperties}
                        onChange={(e) => onChangeSettings({ cardRadius: e.target.valueAsNumber })}
                      />
                      <span className="md3-value-chip">
                        <SpringNumber value={settings.cardRadius} />
                        px
                      </span>
                    </label>
                  </section>
                </div>
              </motion.div>
            )}

            {step === 1 && (
              <motion.div
                key="step-desktop"
                initial={{ opacity: 0, x: direction * 18 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: direction * -18 }}
                transition={{ duration: 0.18, ease: EASINGS.optical }}
                className="flex flex-col gap-3.5"
              >
                <div className="pref-group">
                  <div className="pref-section-label">桌面图标</div>
                  <div className="md3-card grid gap-2 p-4">
                    <div>拖动卡片可重新排列，右键可调整尺寸或复制到另一块屏幕。</div>
                    <div>按住 Ctrl 跨屏拖动可保留原卡片。整理前可在「切换布局」保存当前桌面。</div>
                    <div>按 Ctrl + Alt + 空格搜索应用、文件和待办，按 Ctrl + Enter 定位文件。</div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={!desktopIconsVisible}
                    disabled={desktopBusy === 'icons'}
                    onClick={() => void toggleDesktopIcons()}
                    className="onboarding-hero-toggle pref-toggle"
                  >
                    <span className="md3-icon-badge" aria-hidden>
                      <MonitorOff size={18} />
                    </span>
                    <span className="flex min-w-0 flex-1 flex-col items-start gap-0.5 text-left">
                      <span className="text-[14px] font-semibold">隐藏系统桌面图标</span>
                      <span className="text-[11.5px] font-medium md3-muted">
                        {desktopIconsVisible ? '当前显示原生图标' : '已隐藏原生图标'}
                      </span>
                    </span>
                    <span className="md3-switch" aria-hidden>
                      <span className="md3-switch-thumb">
                        {!desktopIconsVisible && <Check size={13} strokeWidth={3} />}
                      </span>
                    </span>
                  </button>
                </div>

                <div className="pref-group">
                  <div className="pref-section-label">系统集成</div>
                  <section className="md3-card">
                    {renderSwitch('开机自动启动', settings.launchAtLogin, () =>
                      onChangeSettings({ launchAtLogin: !settings.launchAtLogin }),
                    )}
                    {renderSwitch(
                      '添加到 Windows 右键菜单',
                      contextMenuEnabled,
                      () => void toggleContextMenu(),
                      desktopBusy === 'menu',
                    )}
                    {renderSwitch(
                      '创建桌面快捷方式',
                      desktopShortcutEnabled,
                      () => void toggleDesktopShortcut(),
                      desktopBusy === 'shortcut',
                    )}
                    {renderSwitch('固定在桌面底层', settings.pinToDesktop, () =>
                      onChangeSettings({ pinToDesktop: !settings.pinToDesktop }),
                    )}
                  </section>
                </div>

                {desktopError && (
                  <div role="alert" className="md3-error-banner">
                    {desktopError}
                  </div>
                )}
              </motion.div>
            )}

            {step === 2 && (
              <motion.div
                key="step-workspace"
                initial={{ opacity: 0, x: direction * 18 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: direction * -18 }}
                transition={{ duration: 0.18, ease: EASINGS.optical }}
                className="flex flex-col gap-3.5"
              >
                <div className="flex items-center justify-between px-1">
                  <div className="pref-section-label !pl-2">文件夹与文件柜</div>
                  <div className="flex items-center gap-1.5 text-[11.5px] font-medium">
                    <span className="rounded-full bg-[var(--md-sys-color-surface-container-highest)] px-2.5 py-0.5 tabular-nums">
                      文件夹 <SpringNumber value={folders.length} />
                    </span>
                    <span className="rounded-full bg-[var(--md-sys-color-surface-container-highest)] px-2.5 py-0.5 tabular-nums">
                      小组件 <SpringNumber value={widgets.length} />
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <motion.button
                    type="button"
                    whileTap={{ scale: 0.97 }}
                    transition={SPRINGS.snappy}
                    className="onboarding-action-tile"
                    onClick={() => onCreateFolder(2, 2)}
                  >
                    <span className="onboarding-tile-icon">
                      <FolderPlus size={17} />
                    </span>
                    <span className="text-[13px] font-medium">大文件夹</span>
                    <span className="text-[11px] md3-muted">2×2</span>
                  </motion.button>

                  <motion.button
                    type="button"
                    whileTap={{ scale: 0.97 }}
                    transition={SPRINGS.snappy}
                    className="onboarding-action-tile"
                    onClick={() => onCreateFolder(1, 1)}
                  >
                    <span className="onboarding-tile-icon">
                      <FolderPlus size={17} />
                    </span>
                    <span className="text-[13px] font-medium">小文件夹</span>
                    <span className="text-[11px] md3-muted">1×1</span>
                  </motion.button>

                  <motion.button
                    type="button"
                    whileTap={{ scale: 0.97 }}
                    transition={SPRINGS.snappy}
                    className="onboarding-action-tile"
                    onClick={onCreateFileCabinet}
                  >
                    <span className="onboarding-tile-icon">
                      <Archive size={17} />
                    </span>
                    <span className="text-[13px] font-medium">文件柜</span>
                    <span className="text-[11px] md3-muted">3×3</span>
                  </motion.button>
                </div>

                <div className="pref-group">
                  <div className="pref-section-label">常用小组件</div>
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    {QUICK_WIDGETS.map((w) => {
                      const Icon = w.icon;
                      const count = widgetCountByKind[w.kind] ?? 0;
                      return (
                        <motion.button
                          key={w.kind}
                          type="button"
                          whileTap={{ scale: 0.96 }}
                          transition={SPRINGS.snappy}
                          className="onboarding-widget-tile"
                          data-added={count > 0 ? 'true' : undefined}
                          onClick={() => onCreateStyledWidget(w.kind, w.styleId, w.cols, w.rows)}
                        >
                          {count > 0 && (
                            <span className="onboarding-count-badge">
                              <Check size={10} strokeWidth={3} />
                              {count}
                            </span>
                          )}
                          <span className="onboarding-tile-icon">
                            <Icon size={17} />
                          </span>
                          <span className="text-[12.5px] font-medium">{w.name}</span>
                          <span className="text-[10.5px] md3-muted">{w.sizeLabel}</span>
                        </motion.button>
                      );
                    })}
                  </div>
                </div>
              </motion.div>
            )}

            {step === 3 && (
              <motion.div key="step-google" initial={{opacity:0,x:direction*14}} animate={{opacity:1,x:0}} exit={{opacity:0,x:-direction*14}} transition={{duration:.18}} className="flex flex-col gap-3">
                <div className="pref-section-label">Google 账号</div>
                <section className="md3-card py-3">
                  <React.Suspense fallback={null}><GoogleAccount renderSwitch={renderSwitch}/></React.Suspense>
                </section>
                <details className="md3-card p-4">
                  <summary className="cursor-pointer font-medium">如何配置 Google 登录？</summary>
                  <ol className="mt-3 list-decimal space-y-2 pl-5">
                    <li>在 Google Cloud 中启用 Calendar API 和 Tasks API。需要 Gmail 时启用 Gmail API。</li>
                    <li>设置授权受众。测试阶段将自己的邮箱添加为测试用户。</li>
                    <li>创建桌面应用客户端，下载 JSON，在上方导入并登录。</li>
                  </ol>
                  <button className="md3-btn md3-btn-tonal mt-3" onClick={()=>void extensionsOpenExternalUrl('https://console.cloud.google.com/auth/clients')}>打开 Google Cloud <ExternalLink size={14}/></button>
                </details>
                <button className="md3-btn md3-btn-text self-start" onClick={()=>goToStep(4)}>跳过 Google 登录，设置其他邮箱 <ChevronRight size={15}/></button>
              </motion.div>
            )}
            {step === 4 && (
              <motion.div
                key="step-mail"
                initial={{ opacity: 0, x: direction * 18 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: direction * -18 }}
                transition={{ duration: 0.18, ease: EASINGS.optical }}
                className="flex flex-col gap-3"
              >
                {mailAccounts.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {mailAccounts.map((acc) => (
                      <span
                        key={acc.id}
                        className="inline-flex items-center gap-1.5 rounded-full bg-[var(--md-sys-color-primary-container)] px-3 py-1 text-[11.5px] font-medium text-[var(--md-sys-color-on-primary-container)]"
                      >
                        <CheckCircle2 size={13} />
                        {acc.email}
                      </span>
                    ))}
                  </div>
                )}

                <section className="md3-card flex flex-col gap-3 p-4">
                  <div className="flex flex-wrap gap-1.5">
                    {MAIL_PRESETS.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => applyMailPreset(p.id)}
                        className={`md3-chip px-3 py-1 text-xs font-medium ${
                          mailPresetId === p.id ? 'md3-chip-active' : ''
                        }`}
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>

                  <div className="rounded-[18px] bg-[var(--md-sys-color-surface-container-highest)] px-4 py-3">
                    <button className="flex w-full cursor-pointer items-center justify-between font-medium" aria-expanded={showHelp} onClick={()=>setShowHelp(!showHelp)}>
                      如何获取授权码？<ChevronDown size={16} className={showHelp?'rotate-180':''}/>
                    </button>
                    <AutoHeight>{showHelp&&<div className="pt-2">
                      <ol className="list-decimal space-y-1.5 pl-5 leading-relaxed">
                        <li>{helpStart}</li><li>{helpCode}</li>
                        {mailPresetId!=='outlook'&&<li>把授权码粘贴到下方，先测试连接，再保存账号。</li>}
                      </ol>
                      <div className="mt-2 flex gap-2">
                        {helpUrl&&<button className="md3-btn md3-btn-tonal" onClick={()=>void extensionsOpenExternalUrl(helpUrl).catch(()=>setMailError('无法打开默认浏览器'))}>
                          {mailPresetId==='outlook'?'查看微软帮助':'打开邮箱服务商网站'}<ExternalLink size={14}/></button>}
                        {mailPresetId==='gmail'&&<button className="md3-btn md3-btn-text" onClick={()=>goToStep(3)}>Google 登录</button>}
                      </div>
                    </div>}</AutoHeight>
                  </div>
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    <label className="flex flex-col gap-1 text-xs font-medium">
                      <span className="md3-muted">邮箱地址</span>
                      <input
                        type="email"
                        className="md3-input !h-10 !text-[13px]"
                        aria-label="邮箱地址"
                        placeholder="name@qq.com"
                        value={mailForm.email}
                        onChange={(e) => handleMailEmailChange(e.target.value)}
                      />
                    </label>
                    <label className="flex flex-col gap-1 text-xs font-medium">
                      <span className="md3-muted">发件人名称</span>
                      <input
                        type="text"
                        className="md3-input !h-10 !text-[13px]"
                        aria-label="发件人名称"
                        placeholder="可选"
                        value={mailForm.displayName}
                        onChange={(e) => setMailForm((p) => ({ ...p, displayName: e.target.value }))}
                      />
                    </label>
                  </div>

                  <label className="flex flex-col gap-1 text-xs font-medium">
                    <span className="md3-muted inline-flex items-center gap-1">
                      <ShieldCheck size={12} />
                      授权码 / 密码
                    </span>
                    <div className="relative flex items-center">
                      <input
                        type={showMailPassword ? 'text' : 'password'}
                        aria-label="授权码或密码"
                        className="md3-input !h-10 w-full pr-10 !text-[13px]"
                        placeholder="输入 IMAP / SMTP 授权码"
                        value={mailForm.password}
                        onChange={(e) => setMailForm((p) => ({ ...p, password: e.target.value }))}
                      />
                      <button
                        type="button"
                        aria-label={showMailPassword ? '隐藏密码' : '显示密码'}
                        className="md3-icon-btn absolute right-0.5 !h-8 !w-8"
                        onClick={() => setShowMailPassword((v) => !v)}
                      >
                        {showMailPassword ? <EyeOff size={14} /> : <Eye size={14} />}
                      </button>
                    </div>
                  </label>

                  <button
                    type="button"
                    className="flex items-center justify-between rounded-xl px-1 py-0.5 text-xs font-medium md3-muted hover:text-[var(--md-sys-color-on-surface)]"
                    onClick={() => setShowServerFields((v) => !v)}
                  >
                    <span>
                      服务器 · {mailForm.imapHost || '未填写'}:{mailForm.imapPort} / {mailForm.smtpHost || '未填写'}:{mailForm.smtpPort}
                    </span>
                    <ChevronDown
                      size={14}
                      className={`transition-transform ${showServerFields ? 'rotate-180' : ''}`}
                    />
                  </button>

                  <AutoHeight>
                    {showServerFields && (
                      <div className="flex flex-col gap-2 pt-1">
                        <div className="grid grid-cols-[1fr_72px_92px] gap-2">
                          <label className="flex flex-col gap-1 text-xs font-medium">
                            <span className="md3-muted">IMAP 服务器</span>
                            <input
                              type="text"
                              className="md3-input !h-9 !px-3 !text-xs"
                              value={mailForm.imapHost}
                              onChange={(e) => {
                                setMailPresetId('custom');
                                setMailForm((p) => ({ ...p, imapHost: e.target.value }));
                              }}
                            />
                          </label>
                          <label className="flex flex-col gap-1 text-xs font-medium">
                            <span className="md3-muted">端口</span>
                            <input
                              type="number"
                              className="md3-input !h-9 !px-2.5 !text-xs"
                              value={mailForm.imapPort}
                              onChange={(e) =>
                                setMailForm((p) => ({ ...p, imapPort: Number(e.target.value) || 0 }))
                              }
                            />
                          </label>
                          <label className="flex flex-col gap-1 text-xs font-medium">
                            <span className="md3-muted">加密</span>
                            <button type="button" className="md3-chip h-9 cursor-pointer" onClick={()=>setMailForm(p=>({...p,imapSecurity:p.imapSecurity==='tls'?'starttls':'tls'}))}>
                            {mailForm.imapSecurity==='tls'?'SSL/TLS':'STARTTLS'}</button>
                          </label>
                        </div>

                        <div className="grid grid-cols-[1fr_72px_92px] gap-2">
                          <label className="flex flex-col gap-1 text-xs font-medium">
                            <span className="md3-muted">SMTP 服务器</span>
                            <input
                              type="text"
                              className="md3-input !h-9 !px-3 !text-xs"
                              value={mailForm.smtpHost}
                              onChange={(e) => {
                                setMailPresetId('custom');
                                setMailForm((p) => ({ ...p, smtpHost: e.target.value }));
                              }}
                            />
                          </label>
                          <label className="flex flex-col gap-1 text-xs font-medium">
                            <span className="md3-muted">端口</span>
                            <input
                              type="number"
                              className="md3-input !h-9 !px-2.5 !text-xs"
                              value={mailForm.smtpPort}
                              onChange={(e) =>
                                setMailForm((p) => ({ ...p, smtpPort: Number(e.target.value) || 0 }))
                              }
                            />
                          </label>
                          <label className="flex flex-col gap-1 text-xs font-medium">
                            <span className="md3-muted">加密</span>
                            <button type="button" className="md3-chip h-9 cursor-pointer" onClick={()=>setMailForm(p=>({...p,smtpSecurity:p.smtpSecurity==='tls'?'starttls':'tls'}))}>
                            {mailForm.smtpSecurity==='tls'?'SSL/TLS':'STARTTLS'}</button>
                          </label>
                        </div>
                      </div>
                    )}
                  </AutoHeight>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                    <div className="flex flex-wrap items-center gap-3">
                      <button
                        type="button"
                        role="switch"
                        aria-checked={mailForm.notify}
                        className="pref-toggle inline-flex items-center gap-2 text-xs font-medium"
                        onClick={() => setMailForm((p) => ({ ...p, notify: !p.notify }))}
                      >
                        <span className="md3-switch-sm" aria-hidden>
                          <span className="md3-switch-sm-thumb" />
                        </span>
                        <span>新邮件通知</span>
                      </button>

                      {!widgets.some((w) => w.kind === 'mail') && (
                        <button
                          type="button"
                          role="switch"
                          aria-checked={addMailWidgetOnSave}
                          className="pref-toggle inline-flex items-center gap-2 text-xs font-medium"
                          onClick={() => setAddMailWidgetOnSave((v) => !v)}
                        >
                          <span className="md3-switch-sm" aria-hidden>
                            <span className="md3-switch-sm-thumb" />
                          </span>
                          <span>添加邮箱小组件</span>
                        </button>
                      )}
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={mailTesting || mailSaving || !mailForm.email.trim()}
                        className="md3-btn md3-btn-tonal !min-h-[34px] !px-3.5 !text-xs"
                        onClick={() => void handleTestMail()}
                      >
                        {mailTesting ? '测试中…' : '测试连接'}
                      </button>
                      <button
                        type="button"
                        disabled={mailSaving || !mailForm.email.trim()}
                        className="md3-btn md3-btn-filled !min-h-[34px] !px-4 !text-xs"
                        onClick={() => void handleSaveMail()}
                      >
                        {mailSaving ? '保存中…' : '保存账号'}
                      </button>
                    </div>
                  </div>

                  {mailTestResult && (
                    <div
                      className="flex items-center gap-2 rounded-2xl px-3.5 py-2 text-xs font-medium"
                      style={{
                        background:
                          mailTestResult.imapOk && mailTestResult.smtpOk
                            ? 'var(--md-sys-color-primary-container)'
                            : 'var(--md-sys-color-error-container)',
                        color:
                          mailTestResult.imapOk && mailTestResult.smtpOk
                            ? 'var(--md-sys-color-on-primary-container)'
                            : 'var(--md-sys-color-on-error-container)',
                      }}
                    >
                      {mailTestResult.imapOk && mailTestResult.smtpOk ? (
                        <CheckCircle2 size={14} />
                      ) : (
                        <AlertCircle size={14} />
                      )}
                      <span>{mailTestResult.message}</span>
                    </div>
                  )}

                  {mailNotice && (
                    <div
                      className="flex items-center gap-2 rounded-2xl px-3.5 py-2 text-xs font-medium"
                      style={{
                        background: 'var(--md-sys-color-primary-container)',
                        color: 'var(--md-sys-color-on-primary-container)',
                      }}
                    >
                      <CheckCircle2 size={14} />
                      <span>{mailNotice}</span>
                    </div>
                  )}

                  {mailError && (
                    <div role="alert" className="md3-error-banner text-xs">
                      {mailError}
                    </div>
                  )}
                </section>
              </motion.div>
            )}

            {step === 5 && (
              <motion.div
                key="step-agent"
                initial={{ opacity: 0, x: direction * 18 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: direction * -18 }}
                transition={{ duration: 0.18, ease: EASINGS.optical }}
                className="flex flex-col gap-3.5"
              >
                <div className="pref-group">
                  <div className="pref-section-label">是否使用本地 AI Agent？</div>
                  <div className="grid grid-cols-2 gap-2.5">
                    <motion.button
                      type="button"
                      whileTap={{ scale: 0.98 }}
                      transition={SPRINGS.snappy}
                      data-selected={agentChoice === 'yes' ? 'true' : undefined}
                      className="onboarding-choice-card"
                      onClick={handleSelectAgentYes}
                    >
                      <span className="onboarding-tile-icon">
                        <Bot size={18} />
                      </span>
                      <span className="text-[13.5px] font-semibold">我有本地 Agent</span>
                      <span className="text-[11px] md3-muted">Codex / Antigravity / DeepSeek Harness</span>
                    </motion.button>

                    <motion.button
                      type="button"
                      whileTap={{ scale: 0.98 }}
                      transition={SPRINGS.snappy}
                      data-selected={agentChoice === 'no' ? 'true' : undefined}
                      className="onboarding-choice-card"
                      onClick={() => setAgentChoice('no')}
                    >
                      <span className="onboarding-tile-icon">
                        <LayoutGrid size={18} />
                      </span>
                      <span className="text-[13.5px] font-semibold">暂不需要</span>
                      <span className="text-[11px] md3-muted">稍后可在设置中开启 MCP</span>
                    </motion.button>
                  </div>
                </div>

                <AutoHeight>
                  {agentChoice === 'yes' && (
                    <motion.div
                      initial={{ opacity: 0, y: 6 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -4 }}
                      transition={{ duration: 0.18, ease: EASINGS.optical }}
                      className="flex flex-col gap-3.5"
                    >
                      <div className="pref-group">
                        <div className="flex items-center justify-between pr-1">
                          <span className="pref-section-label">1. 复制一段 Prompt 发给你的 Agent</span>
                          {mcpStatus && (
                            <span
                              className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[10.5px] font-medium ${
                                mcpStatus.running
                                  ? 'bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)]'
                                  : 'bg-[var(--md-sys-color-surface-container-highest)] text-[var(--md-sys-color-on-surface-variant)]'
                              }`}
                            >
                              <span
                                className="h-1.5 w-1.5 rounded-full"
                                style={{
                                  background: mcpStatus.running
                                    ? 'var(--md-sys-color-primary)'
                                    : 'var(--md-sys-color-outline)',
                                }}
                              />
                              {mcpStatus.running ? `MCP 已就绪 · ${mcpStatus.port}` : '未启动'}
                            </span>
                          )}
                        </div>

                        <section className="md3-card flex flex-col gap-3 p-3.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap gap-1.5">
                              {AGENT_PRESETS.map((p) => (
                                <button
                                  key={p.type}
                                  type="button"
                                  disabled={mcpBusy}
                                  className={`md3-chip px-2.5 py-1 text-[11.5px] font-medium ${
                                    selectedAgent === p.type ? 'md3-chip-active' : ''
                                  }`}
                                  onClick={() => void setupAgentMcp(p.type)}
                                >
                                  {p.label}
                                </button>
                              ))}
                            </div>

                            <div className="md3-segmented">
                              {(['http', 'stdio'] as const).map((t) => {
                                const active = mcpTransport === t;
                                return (
                                  <button
                                    key={t}
                                    type="button"
                                    disabled={mcpBusy}
                                    aria-pressed={active}
                                    className="px-2.5 py-0.5 text-[10.5px]"
                                    onClick={() => void handleSwitchTransport(t)}
                                  >
                                    {active && (
                                      <SharedPill layoutId="onb-mcp-tr" className="md3-segment-pill" />
                                    )}
                                    <span className="relative z-10 uppercase">{t}</span>
                                  </button>
                                );
                              })}
                            </div>
                          </div>

                          {mcpError && (
                            <div role="alert" className="md3-error-banner text-[11.5px]">
                              {mcpError}
                            </div>
                          )}

                          {mcpSnippet ? (() => {
                            const activePreset =
                              AGENT_PRESETS.find((p) => p.type === selectedAgent) ?? AGENT_PRESETS[0];
                            const setupPrompt = buildAgentSetupPrompt(activePreset.label, mcpSnippet);
                            const promptCopied = copiedKey === 'mcp-setup-prompt';
                            return (
                              <div className="flex flex-col gap-2.5">
                                <div className="onboarding-prompt-hero">
                                  <ScrollArea className="max-h-28" viewportClassName="max-h-28" contentClassName="pr-4" trackInset={4}>
                                    <pre className="m-0 whitespace-pre-wrap break-words font-sans text-[11.5px] leading-relaxed text-[var(--md-sys-color-on-surface)] select-all">
                                      {setupPrompt}
                                    </pre>
                                  </ScrollArea>
                                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                                    <span className="truncate font-mono text-[10.5px] md3-muted">
                                      目标配置 · {mcpSnippet.fileHint}
                                    </span>
                                    <motion.button
                                      type="button"
                                      whileTap={{ scale: 0.96 }}
                                      transition={SPRINGS.snappy}
                                      className="md3-btn md3-btn-filled !min-h-[34px] !px-4 !text-xs"
                                      onClick={() => void copyText(setupPrompt, 'mcp-setup-prompt')}
                                    >
                                      {promptCopied ? <Check size={14} /> : <Copy size={14} />}
                                      <span>{promptCopied ? '已复制，发给 Agent 即可' : '一键复制接入 Prompt'}</span>
                                    </motion.button>
                                  </div>
                                </div>

                                <button
                                  type="button"
                                  className="flex items-center justify-between rounded-xl px-1 py-0.5 text-[11.5px] font-medium md3-muted hover:text-[var(--md-sys-color-on-surface)]"
                                  onClick={() => setShowRawMcpConfig((v) => !v)}
                                >
                                  <span>查看原始 MCP 配置（手动接入）</span>
                                  <ChevronDown
                                    size={14}
                                    className={`transition-transform ${showRawMcpConfig ? 'rotate-180' : ''}`}
                                  />
                                </button>

                                <AutoHeight>
                                  {showRawMcpConfig && (
                                    <div className="flex flex-col gap-1.5 pt-0.5">
                                      <div className="flex items-center justify-between gap-2 text-[11px] md3-muted">
                                        <span className="truncate font-mono">{mcpSnippet.fileHint}</span>
                                        <motion.button
                                          type="button"
                                          whileTap={{ scale: 0.95 }}
                                          transition={SPRINGS.snappy}
                                          className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[var(--md-sys-color-secondary-container)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--md-sys-color-on-secondary-container)]"
                                          onClick={() => void copyText(mcpSnippet.content, 'mcp-snippet')}
                                        >
                                          {copiedKey === 'mcp-snippet' ? <Check size={11} /> : <Copy size={11} />}
                                          {copiedKey === 'mcp-snippet' ? '已复制' : '复制配置'}
                                        </motion.button>
                                      </div>
                                      <ScrollArea
                                        className="max-h-32 rounded-2xl bg-[var(--md-sys-color-surface-container-highest)]"
                                        viewportClassName="max-h-32"
                                        contentClassName="p-2.5 pr-4"
                                        trackInset={5}
                                      >
                                        <pre className="m-0 whitespace-pre-wrap break-all font-mono text-[10.5px] leading-relaxed select-all">
                                          {mcpSnippet.content}
                                        </pre>
                                      </ScrollArea>
                                      {mcpSnippet.cliCommand && (
                                        <button
                                          type="button"
                                          className="flex items-center justify-between gap-2 rounded-xl bg-[var(--md-sys-color-surface-container-highest)] px-3 py-1.5 text-left font-mono text-[10.5px] opacity-90 hover:opacity-100"
                                          onClick={() => void copyText(mcpSnippet.cliCommand!, 'mcp-cli')}
                                        >
                                          <span className="inline-flex min-w-0 items-center gap-1.5">
                                            <Terminal size={12} className="shrink-0 opacity-75" />
                                            <span className="truncate">{mcpSnippet.cliCommand}</span>
                                          </span>
                                          {copiedKey === 'mcp-cli' ? (
                                            <Check size={12} className="shrink-0" />
                                          ) : (
                                            <Copy size={12} className="shrink-0" />
                                          )}
                                        </button>
                                      )}
                                    </div>
                                  )}
                                </AutoHeight>
                              </div>
                            );
                          })() : (
                            <div className="flex items-center justify-center py-4">
                              <button
                                type="button"
                                disabled={mcpBusy}
                                className="md3-btn md3-btn-tonal !min-h-[34px] text-xs"
                                onClick={() => void setupAgentMcp(selectedAgent)}
                              >
                                <Plus size={14} />
                                <span>{mcpBusy ? '正在开启并生成 Prompt…' : '开启本地 MCP 并生成接入 Prompt'}</span>
                              </button>
                            </div>
                          )}
                        </section>
                      </div>

                      <div className="pref-group">
                        <div className="pref-section-label">2. 接入后用自然语言直接指挥 Aura</div>
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                          {AGENT_PROMPT_EXAMPLES.map((ex) => {
                            const copied = copiedKey === `prompt-${ex.id}`;
                            return (
                              <motion.button
                                key={ex.id}
                                type="button"
                                whileTap={{ scale: 0.98 }}
                                transition={SPRINGS.snappy}
                                className="onboarding-prompt-card"
                                onClick={() => void copyText(ex.prompt, `prompt-${ex.id}`)}
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--md-sys-color-primary)]">
                                    <Sparkles size={11} />
                                    {ex.tag}
                                  </span>
                                  <span className="inline-flex items-center gap-1 text-[10.5px] md3-muted">
                                    {copied ? <Check size={11} /> : <Copy size={11} />}
                                    {copied ? '已复制' : '复制'}
                                  </span>
                                </div>
                                <p className="m-0 text-left text-[12px] leading-snug text-[var(--md-sys-color-on-surface)]">
                                  “{ex.prompt}”
                                </p>
                              </motion.button>
                            );
                          })}
                        </div>
                      </div>
                    </motion.div>
                  )}
                </AutoHeight>
              </motion.div>
            )}
          </AnimatePresence>
        </ScrollArea>

        <footer className="pref-footer">
          <button
            type="button"
            className="md3-btn md3-btn-text"
            onClick={onComplete}
          >
            跳过引导
          </button>

          <div className="flex items-center gap-2">
            {step > 0 && (
              <motion.button
                type="button"
                whileTap={{ scale: 0.96 }}
                transition={SPRINGS.snappy}
                className="md3-btn md3-btn-outlined"
                onClick={() => goToStep(step - 1)}
              >
                <ChevronLeft size={15} />
                <span>上一步</span>
              </motion.button>
            )}
            {step < STEPS.length - 1 ? (
              <motion.button
                type="button"
                whileTap={{ scale: 0.96 }}
                transition={SPRINGS.snappy}
                className="md3-btn md3-btn-filled px-5"
                onClick={() => goToStep(step + 1)}
              >
                <span>下一步</span>
                <ChevronRight size={15} />
              </motion.button>
            ) : (
              <motion.button
                type="button"
                whileTap={{ scale: 0.96 }}
                transition={SPRINGS.snappy}
                className="md3-btn md3-btn-filled px-6"
                onClick={onComplete}
              >
                <span>开始使用</span>
              </motion.button>
            )}
          </div>
        </footer>
      </motion.div>
    </motion.div>
  );
};

export default OnboardingModal;
