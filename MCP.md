# Aura 本地 MCP Server 指南

Aura 内置了轻量化的纯 Rust 本地 MCP（Model Context Protocol）服务端，**默认关闭**，开启后仅监听本机回环地址 `127.0.0.1`（默认端口 `27183`），无需额外的 Node/Python 运行时或重复数据存储，直接复用 Aura 后端的日历、待办、备忘录、邮箱、桌面布局、小组件、主题、音乐及系统控制服务，并与桌面界面实时联动。

---

## 1. 快速启用与授权

1. 打开 **Aura 设置** → **智能体**。
2. 打开 **启用本地 MCP**（默认端口 `27183`，可按需修改）。
3. 点击客户端预设按钮（`Codex` / `Antigravity` / `Claude Code` / `DeepSeek` / `自定义`）创建独立授权。
   - 每个客户端拥有独立的 Bearer Token（以 Windows DPAPI 加密存储在 `<data_dir>\mcp_config.json`）。
   - 默认最小权限：除 `邮箱` 默认为 **关闭** 外，其余模块默认为 **只读**。
4. 展开客户端卡片，按需调整各模块的 **关闭 / 只读 / 读写** 权限，切换 **HTTP / Stdio** 传输方式后点击 **复制配置**。

> 提示：Streamable HTTP 端点为 `http://127.0.0.1:27183/mcp`；内置 Stdio 桥接命令为 `<Aura安装目录>\Aura.exe mcp-stdio --port 27183`（通过 `AURA_MCP_TOKEN` 环境变量或 `--token` 传入令牌，设置页「复制配置」会自动填入本机实际路径）。

---

## 2. 主流客户端接入配置

将示例中的 `<YOUR_TOKEN>` 替换为 Aura 设置中复制的实际令牌。

### Codex (`~/.codex/config.toml`)

**Streamable HTTP（推荐）：**

```toml
[mcp_servers.aura]
url = "http://127.0.0.1:27183/mcp"

[mcp_servers.aura.http_headers]
Authorization = "Bearer <YOUR_TOKEN>"
```

**Stdio：**

```toml
[mcp_servers.aura]
command = "C:\\Users\\<YourName>\\AppData\\Local\\Programs\\Aura\\Aura.exe"
args = ["mcp-stdio", "--port", "27183"]

[mcp_servers.aura.env]
AURA_MCP_TOKEN = "<YOUR_TOKEN>"
```

### Antigravity (`~/.gemini/config/mcp_config.json`)

**Stdio（推荐）：**

```json
{
  "mcpServers": {
    "aura": {
      "command": "C:\\Users\\<YourName>\\AppData\\Local\\Programs\\Aura\\Aura.exe",
      "args": ["mcp-stdio", "--port", "27183"],
      "env": {
        "AURA_MCP_TOKEN": "<YOUR_TOKEN>"
      }
    }
  }
}
```

**Streamable HTTP：**

```json
{
  "mcpServers": {
    "aura": {
      "url": "http://127.0.0.1:27183/mcp",
      "headers": {
        "Authorization": "Bearer <YOUR_TOKEN>"
      }
    }
  }
}
```

### Claude Code (`.mcp.json` / `~/.claude.json`)

**Streamable HTTP：**

```json
{
  "mcpServers": {
    "aura": {
      "type": "http",
      "url": "http://127.0.0.1:27183/mcp",
      "headers": {
        "Authorization": "Bearer <YOUR_TOKEN>"
      }
    }
  }
}
```

CLI 一键添加：

```powershell
claude mcp add --transport http aura http://127.0.0.1:27183/mcp --header "Authorization: Bearer <YOUR_TOKEN>"
```

**Stdio：**

```json
{
  "mcpServers": {
    "aura": {
      "type": "stdio",
      "command": "C:\\Users\\<YourName>\\AppData\\Local\\Programs\\Aura\\Aura.exe",
      "args": ["mcp-stdio", "--port", "27183"],
      "env": {
        "AURA_MCP_TOKEN": "<YOUR_TOKEN>"
      }
    }
  }
}
```

### DeepSeek Harness (`$DSH_HOME/cordis.patch.yml`)

**Streamable HTTP：**

```yaml
- insert:
    - id: mcp-aura
      name: '@deepseek-ai/dsh-mcp-client'
      config:
        serverName: 'aura'
        transport: 'streamable-http'
        url: 'http://127.0.0.1:27183/mcp'
        headers:
          Authorization: 'Bearer <YOUR_TOKEN>'
```

**Stdio：**

```yaml
- insert:
    - id: mcp-aura
      name: '@deepseek-ai/dsh-mcp-client'
      config:
        serverName: 'aura'
        transport: 'stdio'
        command: 'C:\Users\<YourName>\AppData\Local\Programs\Aura\Aura.exe'
        args:
          - 'mcp-stdio'
          - '--port'
          - '27183'
        env:
          AURA_MCP_TOKEN: '<YOUR_TOKEN>'
```

---

## 3. 安全机制

| 机制 | 说明 |
| --- | --- |
| 默认关闭 | `enabled: false` 时不绑定端口、不创建监听线程、零常驻开销。 |
| 仅限本机 | 强制绑定 `127.0.0.1`，校验连接来源 IP、HTTP `Host` 及 `Origin`，非本机直接返回 `403`。 |
| 独立令牌 + DPAPI | 每个客户端使用独立 `aura_mcp_<48-hex>` 令牌，落盘采用 Windows DPAPI 加密，鉴权使用常量时间比较。 |
| 细粒度权限 | 9 个业务域（`calendar` / `todo` / `memo` / `mail` / `layout` / `widgets` / `theme` / `music` / `system`）独立配置 `none` / `read` / `write`；`tools/list` 和 `resources/list` 动态裁剪。 |
| 敏感操作确认 | 以下操作在全局及客户端确认开启时，会在 Aura 置顶确认弹窗中展示客户端名称、工具与参数摘要，等待用户点击 **允许本次** / **拒绝**（默认 60s 超时自动拒绝）。 |
| 边界保护 | MCP 不可修改 `launchAtLogin`（开机自启）；文件夹/小组件删除仅移除 Aura 布局引用，不删除磁盘文件。 |

**触发确认的敏感操作：**
- `aura_mail_send`（发送外部邮件）
- `aura_mail_delete_permanent`（永久删除邮件）
- `aura_mail_move_message`（当 `target` 为 `trash` / `junk` 或包含 `delete`/`trash`/`junk`）
- `aura_calendar_delete_event`（删除日程）
- `aura_todo_delete`（删除待办）
- `aura_folder_delete`（删除文件夹卡片）
- `aura_widget_delete`（删除小组件）
- `aura_system_control`（当 `action` 为 `empty_recycle_bin`、`lock`、`sleep`）

---

## 4. 协议与端点

- 支持 MCP 协议版本：`2025-06-18`、`2025-03-26`（默认）、`2024-11-05`。
- 端点：
  - `GET /health`：轻量健康检查，返回 `{"ok":true,"service":"aura-mcp","version":"..."}`。
  - `POST /mcp`：JSON-RPC 2.0 单条/批量请求；通知返回 `202 Accepted`；响应附带 `Mcp-Session-Id`。
  - `GET /mcp`：返回 `405 Method Not Allowed`（`Allow: POST, DELETE`）。
  - `DELETE /mcp`：销毁当前会话并返回 `200 OK`。
- 已实现方法：`initialize`、`notifications/initialized`、`ping`、`tools/list`、`tools/call`、`resources/list`、`resources/read`。

---

## 5. 工具与资源清单（36 工具 / 5 资源）

### 日历 (`calendar`)
| 工具 | 权限 | 敏感确认 | 参数 | 说明 |
| --- | --- | --- | --- | --- |
| `aura_calendar_list` | read | - | `startDate?`, `endDate?`, `categoryId?`, `includeTasks?` | 查询日期范围日程与展示在日历上的待办（展开重复规则，最多 366 天）。 |
| `aura_calendar_create_event` | write | - | `title*`, `startDate*`, `endDate?`, `startTime?`, `endTime?`, `allDay?`, `location?`, `notes?`, `categoryId?`, `priority?`, `recurrence?`, `reminderEnabled?`, `reminderMinutesBefore?`, `syncToTodo?` | 创建日程并实时同步桌面与提醒队列。 |
| `aura_calendar_update_event` | write | - | `id*`, 其余同创建 + `done?`, `toggleCompletedDate?` | 修改日程或切换某重复日期完成状态。 |
| `aura_calendar_delete_event` | write | 是 | `id*` | 永久删除指定日程。 |

### 待办 (`todo`)
| 工具 | 权限 | 敏感确认 | 参数 | 说明 |
| --- | --- | --- | --- | --- |
| `aura_todo_list` | read | - | `scope?` (`all`/`today`/`upcoming`/`overdue`/`high`/`completed`), `categoryId?`, `query?`, `includeCompleted?` | 筛选待办并返回统计计数。 |
| `aura_todo_create` | write | - | `title*`, `notes?`, `categoryId?`, `priority?`, `dueDate?`, `dueTime?`, `endTime?`, `allDay?`, `recurrence?`, `reminderEnabled?`, `reminderMinutesBefore?`, `subtasks?`, `showOnCalendar?` | 新建待办事项。 |
| `aura_todo_update` | write | - | `id*`, `done?`, `completedDate?`, 其余同创建 | 更新待办状态、内容、子任务或截止时间。 |
| `aura_todo_delete` | write | 是 | `id*` | 永久删除指定待办。 |

### 备忘录 (`memo`)
| 工具 | 权限 | 敏感确认 | 参数 | 说明 |
| --- | --- | --- | --- | --- |
| `aura_memo_list` | read | - | 无 | 列出全部桌面备忘录小组件及正文。 |
| `aura_memo_update` | write | - | `text*`, `widgetId?`, `mode?` (`replace`/`append`/`prepend`), `createIfMissing?`, `style?` (`paper`/`plain`), `monitor?` | 更新备忘录内容，缺失时可自动创建。 |

### 邮箱 (`mail`)
| 工具 | 权限 | 敏感确认 | 参数 | 说明 |
| --- | --- | --- | --- | --- |
| `aura_mail_list_accounts` | read | - | 无 | 列出已配置邮箱账户与未读数（不含密码）。 |
| `aura_mail_list_messages` | read | - | `accountId?` (默认 `"all"`), `mailbox?`, `sync?`, `unreadOnly?`, `limit?` | 获取邮件摘要列表。 |
| `aura_mail_list_folders` | read | - | `accountId*`, `force?` | 列出 IMAP 分区。 |
| `aura_mail_read_message` | read | - | `accountId*`, `uid*`, `mailbox?`, `includeHtml?` | 读取邮件正文及附件元数据（默认省略 HTML）。 |
| `aura_mail_mark_seen` | write | - | `accountId*`, `uid*`, `seen*`, `mailbox?` | 标记已读/未读。 |
| `aura_mail_toggle_flag` | write | - | `accountId*`, `uid*`, `flagged*`, `mailbox?` | 设置/取消星标。 |
| `aura_mail_move_message` | write | 动态 | `accountId*`, `uid*`, `fromMailbox?`, `target*` | 移动邮件分区（移至 `trash`/`junk` 触发确认）。 |
| `aura_mail_send` | write | 是 | `accountId*`, `to*`, `subject*`, `body*`, `inReplyTo?` | 通过指定账户发送邮件。 |
| `aura_mail_delete_permanent` | write | 是 | `accountId*`, `uid*`, `mailbox?` | 永久删除邮件。 |

### 桌面布局 (`layout`)
| 工具 | 权限 | 敏感确认 | 参数 | 说明 |
| --- | --- | --- | --- | --- |
| `aura_layout_get` | read | - | 无 | 读取显示器、系统图标显隐状态及文件夹/小组件/独立图标布局。 |
| `aura_desktop_entries_list` | read | - | `query?`, `kind?` (`app`/`file`/`folder`/`url`) | 列出个人与公共桌面项目。 |
| `aura_folder_create` | write | - | `title*`, `cols?`, `rows?`, `x?`, `y?`, `monitor?`, `showItemLabels?`, `sortMode?` | 新建桌面文件夹卡片并自动找空位。 |
| `aura_folder_update` | write | - | `folder*`, `title?`, `x?`, `y?`, `cols?`, `rows?`, `monitor?`, `showItemLabels?`, `sortMode?` | 修改文件夹属性。 |
| `aura_folder_manage_items` | write | - | `folder*`, `action*` (`add`/`remove`/`reorder`/`toggle_pin`), `targets?`, `item?`, `position?` | 管理文件夹内引用项目（不动磁盘文件）。 |
| `aura_folder_delete` | write | 是 | `folder*` | 移除文件夹卡片（不删磁盘文件）。 |

### 小组件 (`widgets`)
| 工具 | 权限 | 敏感确认 | 参数 | 说明 |
| --- | --- | --- | --- | --- |
| `aura_widgets_catalog` | read | - | 无 | 获取 9 类小组件及样式目录。 |
| `aura_widgets_list` | read | - | `kind?`, `monitor?` | 列出桌面上的小组件实例。 |
| `aura_widget_create` | write | - | `kind*`, `style?`, `cols?`, `rows?`, `x?`, `y?`, `monitor?`, `config?` | 创建小组件并自动落位。 |
| `aura_widget_update` | write | - | `widgetId*`, `style?`, `cols?`, `rows?`, `x?`, `y?`, `monitor?`, `configPatch?` | 更新位置、尺寸、样式或合并配置。 |
| `aura_widget_delete` | write | 是 | `widgetId*` | 删除指定小组件。 |

### 外观主题 (`theme`)
| 工具 | 权限 | 敏感确认 | 参数 | 说明 |
| --- | --- | --- | --- | --- |
| `aura_theme_get` | read | - | 无 | 获取当前外观设置及壁纸摘要。 |
| `aura_theme_update` | write | - | `expandMode?`, `glassTheme?`, `material?`, `refraction?`, `cardRadius?`, `glassOpacity?`, `blurAmount?`, `iconSize?`, `showFolderTitle?`, `showExpandedLabels?`, `snapToGrid?`, `pinToDesktop?`, `monitor?` | 实时调整外观设置并校验范围。 |

### 音乐控制 (`music`)
| 工具 | 权限 | 敏感确认 | 参数 | 说明 |
| --- | --- | --- | --- | --- |
| `aura_music_status` | read | - | 无 | 读取全局媒体会话播放状态。 |
| `aura_music_control` | write | - | `action*` (`play`/`pause`/`toggle`/`next`/`previous`/`seek`), `positionMs?` | 控制播放并刷新桌面音乐卡片。 |

### 系统状态 (`system`)
| 工具 | 权限 | 敏感确认 | 参数 | 说明 |
| --- | --- | --- | --- | --- |
| `aura_system_status` | read | - | `includeMetrics?`, `includeControls?` | 获取 CPU/GPU/内存/磁盘/温度/电量/音量/亮度/无线状态。 |
| `aura_system_control` | write | 动态 | `action*` (`set_volume`/`toggle_mute`/`toggle_mic`/`set_brightness`/`toggle_wifi`/`toggle_bluetooth`/`toggle_theme`/`empty_recycle_bin`/`lock`/`sleep`), `value?` | 执行系统快捷控制（清空回收站/锁屏/睡眠触发确认）。 |

### Resources
- `aura://planner/today`（scope: `calendar`）
- `aura://memos`（scope: `memo`）
- `aura://layout`（scope: `layout`）
- `aura://theme`（scope: `theme`）
- `aura://status`（scope: `system`）

---

## 6. 实时联动事件

| 领域 | 后端事件 | 前端接收位置 |
| --- | --- | --- |
| 日历 / 待办 | `aura://planner-updated` | `src/widgets/plannerStore.ts` |
| 邮箱 | `mail-updated` | `src/widgets/mailStore.ts` |
| 桌面布局 / 文件夹 / 小组件 / 备忘录 / 主题 | `aura://state-updated` | `src/Workspace.tsx` (`applyExternalState`) |
| 音乐 / 系统控制中心 | `aura://live-refresh` | `src/widgets/live.ts` |
| 敏感操作确认 | `aura://mcp-confirm-request` / `aura://mcp-confirm-resolved` | `src/App.tsx` + `src/OverlayApp.tsx` |

---

## 7. 开发扩展指南

为后续新增小组件或业务模块开放 MCP 工具：

1. 在 `src-tauri/src/mcp/config.rs` 的 `ALL_SCOPES` 中新增领域元数据 `(id, name, description)`（若归属已有领域如 `widgets` 则跳过）。
2. 新建 `src-tauri/src/mcp/tools_<domain>.rs`，实现 `pub fn register(reg: &mut ToolRegistry)`，使用 `reg.register_tool(ToolDef { ... })` 和 `reg.register_resource(ResourceDef { ... })` 声明：
   - `scope` 与 `access`（`AccessLevel::Read` / `Write`）
   - `sensitive`（`SensitiveCheck::Never` / `Always("...")` / `Dynamic(fn)`）
   - `input_schema`（JSON Schema）与 `handler`（复用现有 Rust 业务服务，变更状态后发对应 Tauri 事件）。
3. 在 `src-tauri/src/mcp/mod.rs` 声明 `pub mod tools_<domain>;`，在 `src-tauri/src/mcp/registry.rs` 的 `build_default_registry()` 中调用 `super::tools_<domain>::register(&mut reg);`。
4. 若前端存在独立的本地缓存 store，参照 `src/widgets/live.ts` 监听对应事件触发刷新即可。
