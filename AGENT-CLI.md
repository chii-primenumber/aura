# Aura 本机命令接口

在 PowerShell 中使用下面的命令。Windows 图形程序直接运行可能不会等待结果，接入管道可让 PowerShell 等待并读取输出。

```powershell
$aura = "$env:LOCALAPPDATA\Programs\Aura\Aura.exe"
& $aura --help | Out-Host
& $aura desktop list | ConvertFrom-Json
& $aura folder list | ConvertFrom-Json
& $aura layout export '.\整理前.json' | ConvertFrom-Json
& $aura folder create '开发工具' --size 2x2 --at 80 160 | ConvertFrom-Json
& $aura folder add '开发工具' 'Visual Studio Code' 'C:\Tools\Demo.exe' | ConvertFrom-Json
& $aura folder reorder '开发工具' 'Demo' 1 | ConvertFrom-Json
& $aura folder rename '开发工具' '编程' | ConvertFrom-Json
& $aura folder move '编程' 320 240 | ConvertFrom-Json
& $aura folder resize '编程' 3x2 | ConvertFrom-Json
& $aura folder remove '编程' 'Demo' | ConvertFrom-Json
& $aura layout import '.\整理前.json' --dry-run | ConvertFrom-Json
& $aura layout import '.\整理前.json' | ConvertFrom-Json
```

示例中的名称和路径需要换成本机已有的目标。可用 `desktop list` 读取个人和公共桌面项目。目标可写桌面显示名、完整文件名或绝对路径，相对路径请带 `.\`。名称不区分大小写，重名请用完整路径。已存在的文件夹、图标可用 ID 定位。添加时传入的是文件路径或桌面名称，不是已有图标 ID。

- 命令会唤起未运行的程序，已运行时直接更新窗口。写入时先关闭弹窗、结束拖动。读取命令可在弹窗打开时执行。
- 新文件夹默认 2×2，尺寸按列×行填写，范围 1 到 6。坐标是当前显示器工作区左上角起算的逻辑像素。超出边界或发生重叠时尝试调整，实际位置以返回值为准。
- 添加多个项目时先解析整批路径，任意一项无法读取就取消整批。相同文件夹按目标路径去重，跨文件夹允许重复。排序从 1 开始。移除只解除关联，不改动磁盘上的目标。
- `layout export` 不带路径会直接返回布局。写文件时使用新的 JSON 文件名，已有文件需显式加 `--force`。保留导出的 `version: 1`、`folders` 和项目字段，可编辑标题、坐标、行列、项目及排列顺序。导入时图标从本机重新解析。
- `layout import` 替换全部文件夹，不更改应用设置。导入前建议导出备份并用 `--dry-run` 检查格式与排布。预览不检查目标文件是否存在，已失效的快捷方式会保留。只导入可信的布局。
- 除帮助外，每次调用输出一行 UTF-8 JSON。成功返回 `{"ok":true,"result":...}`，退出码 0。失败返回 `{"ok":false,"error":"..."}`，退出码 1。等待超过 45 秒时先读取列表复核，避免重复操作。

程序用当前用户的应用数据目录交换临时请求和回复，通过现有的单实例机制唤醒窗口，无需 HTTP 服务。Agent 应以同一 Windows 用户、同一权限级别运行。

## 验证

退出 Aura 后在项目根目录执行 `python tests/agent_smoke.py`。脚本用独立的临时配置启动实例，读取本机桌面列表，在测试配置中验证命令并退出。
