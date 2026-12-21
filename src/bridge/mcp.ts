import { invoke, isTauri } from '@tauri-apps/api/core';
import type {
  McpClientConfigSnippet,
  McpClientCreated,
  McpClientPublic,
  McpConfirmRequest,
  McpScopeMeta,
  McpScopePermission,
  McpStatusSnapshot,
} from '../types';

const PREVIEW_SCOPES: McpScopeMeta[] = [
  { id: 'calendar', name: '日历', description: '查询、创建、修改及删除日程' },
  { id: 'todo', name: '待办', description: '查询、创建、修改及删除待办事项' },
  { id: 'memo', name: '备忘录', description: '读取及更新桌面备忘录内容' },
  { id: 'mail', name: '邮箱', description: '读取邮箱账户/邮件及发送/整理操作' },
  { id: 'layout', name: '桌面布局', description: '读取及管理文件夹与桌面项目' },
  { id: 'widgets', name: '小组件', description: '查询、创建、配置及删除小组件' },
  { id: 'theme', name: '外观主题', description: '读取及调整玻璃材质、圆角与主题设置' },
  { id: 'music', name: '音乐控制', description: '查询当前播放状态及控制切歌/进度' },
  { id: 'system', name: '系统状态', description: '查询 CPU/GPU/内存及音量/亮度等系统控制' },
];

const hasNative = () => isTauri() || (typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window);

const defaultPerms = (): Record<string, McpScopePermission> =>
  Object.fromEntries(PREVIEW_SCOPES.map((s) => [s.id, s.id === 'mail' ? 'none' : 'read']));

let previewStatus: McpStatusSnapshot = {
  enabled: false,
  running: false,
  bindAddr: '127.0.0.1:27183',
  endpointUrl: 'http://127.0.0.1:27183/mcp',
  port: 27183,
  lastError: null,
  confirmSensitive: true,
  confirmTimeoutSecs: 60,
  exePath: 'E:\\AuraFolders\\Aura.exe',
  scopes: PREVIEW_SCOPES,
  clients: [],
  recentLogs: [],
};

const previewTokens = new Map<string, string>();

function buildPreviewSnippet(
  clientId: string,
  format: string,
  transport: string,
): McpClientConfigSnippet {
  const token = previewTokens.get(clientId) ?? 'aura_mcp_demo_preview_token';
  const url = `http://127.0.0.1:${previewStatus.port}/mcp`;
  const exe = previewStatus.exePath;
  const stdio = transport === 'stdio';

  if (format === 'codex') {
    return {
      format,
      transport,
      fileHint: '~/.codex/config.toml',
      language: 'toml',
      cliCommand: null,
      content: stdio
        ? `[mcp_servers.aura]\ncommand = ${JSON.stringify(exe)}\nargs = ["mcp-stdio", "--port", "${previewStatus.port}"]\n\n[mcp_servers.aura.env]\nAURA_MCP_TOKEN = ${JSON.stringify(token)}\n`
        : `[mcp_servers.aura]\nurl = ${JSON.stringify(url)}\n\n[mcp_servers.aura.http_headers]\nAuthorization = ${JSON.stringify(`Bearer ${token}`)}\n`,
    };
  }
  if (format === 'antigravity') {
    return {
      format,
      transport,
      fileHint: '~/.gemini/config/mcp_config.json',
      language: 'json',
      cliCommand: null,
      content: JSON.stringify(
        {
          mcpServers: {
            aura: stdio
              ? { command: exe, args: ['mcp-stdio', '--port', String(previewStatus.port)], env: { AURA_MCP_TOKEN: token } }
              : { url, headers: { Authorization: `Bearer ${token}` } },
          },
        },
        null,
        2,
      ),
    };
  }
  if (format === 'claude-code') {
    return {
      format,
      transport,
      fileHint: '.mcp.json / ~/.claude.json',
      language: 'json',
      cliCommand: stdio
        ? `claude mcp add aura --env AURA_MCP_TOKEN=${token} -- "${exe}" mcp-stdio --port ${previewStatus.port}`
        : `claude mcp add --transport http aura ${url} --header "Authorization: Bearer ${token}"`,
      content: JSON.stringify(
        {
          mcpServers: {
            aura: stdio
              ? { type: 'stdio', command: exe, args: ['mcp-stdio', '--port', String(previewStatus.port)], env: { AURA_MCP_TOKEN: token } }
              : { type: 'http', url, headers: { Authorization: `Bearer ${token}` } },
          },
        },
        null,
        2,
      ),
    };
  }
  if (format === 'deepseek-harness') {
    return {
      format,
      transport,
      fileHint: '$DSH_HOME/cordis.patch.yml',
      language: 'yaml',
      cliCommand: null,
      content: stdio
        ? `- insert:\n    - id: mcp-aura\n      name: '@deepseek-ai/dsh-mcp-client'\n      config:\n        serverName: 'aura'\n        transport: 'stdio'\n        command: '${exe}'\n        args:\n          - 'mcp-stdio'\n          - '--port'\n          - '${previewStatus.port}'\n        env:\n          AURA_MCP_TOKEN: '${token}'\n`
        : `- insert:\n    - id: mcp-aura\n      name: '@deepseek-ai/dsh-mcp-client'\n      config:\n        serverName: 'aura'\n        transport: 'streamable-http'\n        url: '${url}'\n        headers:\n          Authorization: 'Bearer ${token}'\n`,
    };
  }
  return {
    format: 'custom',
    transport,
    fileHint: 'mcp.json',
    language: 'json',
    cliCommand: null,
    content: JSON.stringify(
      {
        mcpServers: {
          aura: stdio
            ? { command: exe, args: ['mcp-stdio', '--port', String(previewStatus.port)], env: { AURA_MCP_TOKEN: token } }
            : { type: 'http', url, headers: { Authorization: `Bearer ${token}` } },
        },
      },
      null,
      2,
    ),
  };
}

export async function mcpGetStatus(): Promise<McpStatusSnapshot> {
  if (hasNative()) return invoke<McpStatusSnapshot>('mcp_get_status');
  return { ...previewStatus, clients: previewStatus.clients.map((c) => ({ ...c, permissions: { ...c.permissions } })) };
}

export async function mcpSetServerConfig(params: {
  enabled: boolean;
  port: number;
  confirmSensitive: boolean;
  confirmTimeoutSecs: number;
}): Promise<McpStatusSnapshot> {
  if (hasNative()) {
    return invoke<McpStatusSnapshot>('mcp_set_server_config', params);
  }
  previewStatus = {
    ...previewStatus,
    enabled: params.enabled,
    running: params.enabled,
    port: params.port,
    bindAddr: `127.0.0.1:${params.port}`,
    endpointUrl: `http://127.0.0.1:${params.port}/mcp`,
    confirmSensitive: params.confirmSensitive,
    confirmTimeoutSecs: params.confirmTimeoutSecs,
  };
  return mcpGetStatus();
}

export async function mcpCreateClient(name: string, clientType: string): Promise<McpClientCreated> {
  if (hasNative()) {
    return invoke<McpClientCreated>('mcp_create_client', { name, clientType });
  }
  const id = `preview-${Date.now()}`;
  const tok = `aura_mcp_${Math.random().toString(16).slice(2, 10)}demo9f3a`;
  previewTokens.set(id, tok);
  const client: McpClientPublic = {
    id,
    name,
    clientType,
    enabled: true,
    tokenPreview: `aura_mcp_${tok.slice(9, 13)}…${tok.slice(-4)}`,
    permissions: defaultPerms(),
    requireConfirm: true,
    createdAt: Math.floor(Date.now() / 1000),
    lastUsedAt: null,
    callCount: 0,
  };
  previewStatus = { ...previewStatus, clients: [...previewStatus.clients, client] };
  return { client, status: await mcpGetStatus() };
}

export async function mcpUpdateClient(params: {
  clientId: string;
  name?: string;
  enabled?: boolean;
  permissions?: Record<string, McpScopePermission>;
  requireConfirm?: boolean;
}): Promise<McpStatusSnapshot> {
  if (hasNative()) {
    return invoke<McpStatusSnapshot>('mcp_update_client', params);
  }
  previewStatus = {
    ...previewStatus,
    clients: previewStatus.clients.map((c) =>
      c.id !== params.clientId
        ? c
        : {
            ...c,
            name: params.name ?? c.name,
            enabled: params.enabled ?? c.enabled,
            permissions: params.permissions ? { ...params.permissions } : c.permissions,
            requireConfirm: params.requireConfirm ?? c.requireConfirm,
          },
    ),
  };
  return mcpGetStatus();
}

export async function mcpRotateClientToken(clientId: string): Promise<McpStatusSnapshot> {
  if (hasNative()) {
    return invoke<McpStatusSnapshot>('mcp_rotate_client_token', { clientId });
  }
  const tok = `aura_mcp_${Math.random().toString(16).slice(2, 10)}rot7c1e`;
  previewTokens.set(clientId, tok);
  previewStatus = {
    ...previewStatus,
    clients: previewStatus.clients.map((c) =>
      c.id === clientId
        ? { ...c, tokenPreview: `aura_mcp_${tok.slice(9, 13)}…${tok.slice(-4)}` }
        : c,
    ),
  };
  return mcpGetStatus();
}

export async function mcpDeleteClient(clientId: string): Promise<McpStatusSnapshot> {
  if (hasNative()) {
    return invoke<McpStatusSnapshot>('mcp_delete_client', { clientId });
  }
  previewTokens.delete(clientId);
  previewStatus = {
    ...previewStatus,
    clients: previewStatus.clients.filter((c) => c.id !== clientId),
  };
  return mcpGetStatus();
}

export async function mcpGetClientConfig(
  clientId: string,
  format: string,
  transport: string,
): Promise<McpClientConfigSnippet> {
  if (hasNative()) {
    return invoke<McpClientConfigSnippet>('mcp_get_client_config', { clientId, format, transport });
  }
  return buildPreviewSnippet(clientId, format, transport);
}

export async function mcpResolveConfirmation(id: string, approved: boolean): Promise<void> {
  if (hasNative()) {
    await invoke('mcp_resolve_confirmation', { id, approved });
  }
}

export async function mcpListPendingConfirmations(): Promise<McpConfirmRequest[]> {
  if (hasNative()) {
    return invoke<McpConfirmRequest[]>('mcp_list_pending_confirmations');
  }
  return [];
}
