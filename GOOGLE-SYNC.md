# Aura · Google 日历与待办

打开 **设置 → 账号与同步 → Google 日历与待办**。首次连接时，在系统浏览器中选择账号并授权。回到 Aura 后，分别开启主日历、默认任务清单。仅登录不会开始同步。

## 首次连接

- **同时上传已有本地内容** 默认关闭。未勾选时，这批旧记录继续只保存在本机，新建的普通记录会双向同步。每个数据源第一次启用时可以单独选择。已有相同内容的两端记录没有共同 ID，勾选上传可能产生同名条目。
- 开启之后，修改或删除已关联条目会影响另一端。Aura 通过本地界面或已授权 MCP 工具写入的日程和待办使用同一份本地数据。OAuth 令牌只由 Rust 同步服务使用。
- 每个数据目录的每个同步源绑定原 Google 账号。断开连接会移除本机登录令牌，保留两端记录和同步关系。重新连接请用原账号。需要彻底撤销授权时，在 [Google 账号连接管理](https://myaccount.google.com/connections) 中移除 Aura。
- 暂停可保留现有配置。重新启用后会合并离线期间的修改。正常每 5 分钟检查云端变化，本地保存后等待约 2 秒合并提交。可以点击 **立即同步**。
- 首次尝试建议用一条测试日程和一条测试任务。分别在 Aura 和手机上创建，检查对端显示、修改标题和完成状态，最后只删除测试记录。

## 同步范围

| 类型 | 处理方式 |
| --- | --- |
| Google 主日历 | 首次读取过去 90 天到未来 365 天内的普通个人日程，定期刷新窗口。同步标题、描述、地点、起止日期与时间、全天标记。带参会者、受锁定或特殊类型的日程不参与。 |
| Google Tasks | 默认清单中的普通顶层任务，支持标题、备注、安排日期和完成状态。分配任务及子任务不单独同步。 |
| 重复日程 | Google 端的普通个人重复日程按单次实例读取。Aura 本地重复规则不上传，不支持编辑整个云端系列。 |
| 本地属性 | 分类、优先级、提醒、子任务、任务的具体时间和组件显示偏好保留在 Aura。 |
| 冲突 | 两端同时修改同一记录且同步字段不同，保留云端条目及本地冲突副本。云端删除时本地尚有未同步修改会保留本地记录。 |

同步使用 Google Calendar 的 [增量标记](https://developers.google.com/workspace/calendar/api/guides/sync) 和 [Tasks 列表增量查询](https://developers.google.com/workspace/tasks/reference/rest/v1/tasks/list)。[Tasks 的安排日期](https://developers.google.com/workspace/tasks/reference/rest/v1/tasks) 只保留日期。

## 自行从源码编译（开发者）

官方发布的 `Aura-Setup` 安装包已内置 Aura 的桌面 OAuth 客户端，普通用户直接在 **引导界面** 或 **设置 → 账号与同步** 点击 **使用 Google 登录** 即可，无需配置 Google Cloud。

如果你从 GitHub 源码自行编译（公开仓库不含 OAuth 客户端凭据），可按以下步骤配置自己的桌面应用客户端，并在编译时通过环境变量 `AURA_GOOGLE_CLIENT_ID` / `AURA_GOOGLE_CLIENT_SECRET`（或本地忽略文件 `google-oauth.local.json`）注入，或在界面中手动导入 JSON：

1. 在 [API 库](https://console.cloud.google.com/apis/library) 选择创建客户端的项目，启用 Google Calendar API 和 Google Tasks API。
2. 在 [Google Auth Platform](https://console.cloud.google.com/auth/overview) 配置品牌和受众。外部测试模式下把登录邮箱加入测试用户。详见 [Google 授权设置](https://developers.google.com/workspace/guides/configure-oauth-consent)。
3. 数据访问权限使用 `openid`、`profile`、`https://www.googleapis.com/auth/userinfo.email`、`https://www.googleapis.com/auth/userinfo.profile`、`https://www.googleapis.com/auth/calendar.events.owned`、`https://www.googleapis.com/auth/tasks`（Gmail 邮箱接入统一在邮箱页使用 Google 应用专用密码，不申请受限的 Gmail OAuth 范围）。
4. 创建普通[桌面应用客户端](https://developers.google.com/workspace/guides/create-credentials)，下载 JSON。授权采用 [系统浏览器、PKCE 和本机回调](https://developers.google.com/identity/protocols/oauth2/native-app)，不需要部署服务器。
5. 外部应用处于测试状态时，日历与任务权限的[刷新令牌通常 7 天过期](https://developers.google.com/identity/protocols/oauth2#expiration)。对外发布前按 Google 要求完成应用验证。

## 数据文件

- `google-sync.bin` 保存当前 Windows 用户的 DPAPI 加密配置，首字节为启动标志。不要把下载的 OAuth JSON 或登录令牌提交到仓库或打入安装包。
- `planner.json` 和 `planner.bak` 保存本地规划内容及同步关系。文件本身不加密，应按个人数据保护。同步期间若旧窗口提交过期版本，Aura 另存 `planner-conflict.json` 并提示重新编辑。
- 未开启同步时，无 Google 常驻线程、网络轮询或监听端口。设置页面展开 Google 管理后才加载其前端模块。
