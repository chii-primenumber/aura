# AuraFolders 桌面菜单

资源管理器通过稀疏 MSIX 包加载 IExplorerCommand 扩展。运行目录内保留 Aura.exe 和 AuraFoldersMenu.dll。移动程序目录时需要重新注册外部路径。

- 在 x64 Windows 上运行 shell\build.cmd。需要 Visual Studio C++ Build Tools 和 Windows SDK。未签名的 DLL 和 MSIX 输出到 src-tauri\target\menu，不会覆盖运行中的版本。
- 安装前使用发布者为 CN=AuraFolders 的受信任代码签名证书签署 MSIX。升级同名包时递增清单中的 Version。将 DLL 放在 EXE 同一目录，执行 Add-AppxPackage -Path <签名包路径> -ExternalLocation <EXE所在目录>。
- 应用开关控制 HKCU\Software\Classes\Directory\Background\shell\AuraFolders。键存在时扩展显示。关闭开关隐藏入口，保留安装包。
- 在 x64 开发者命令提示符编译 shell\check.cpp 并链接 ole32.lib，运行后可检查 COM 激活、图标和子菜单数量。检查程序不会启动菜单命令。
- 卸载扩展时，先关闭应用内菜单开关，再执行 Get-AppxPackage AuraFolders.DesktopMenu | Remove-AppxPackage。若使用了专用本机证书，确认其他安装包未使用它后，可按证书指纹从本机“受信任人”中移除。
