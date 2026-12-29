# dsh-win-autostart

为 **DeepSeek Harness（DSH）0.4** 打造的 Windows 开机自启动插件：在 DSH Desktop 的设置页点一下开关，登录 Windows 后自动启动 DSH Desktop。

![DSH Desktop 0.4.0-rc.1 设置页中的开机自启动开关](docs/settings.png)

> 社区第三方插件，不是 DeepSeek 官方组件。界面文案跟随 DSH 语言设置，支持简体中文和英文。

## 功能

- 在 **设置 → 通用 → 数据管理** 中增加「开机自动启动 DeepSeek Harness」开关。
- 开启后写入当前用户的 Windows 启动项，**不需要管理员权限**，下次登录 Windows 时生效。
- 关闭后立即移除启动项；只增删本插件自己的值，不覆盖其他启动项。
- 开关状态保存在当前 DSH profile 中，重启 DSH 或浏览器后仍然保留。
- 每次 DSH 启动都会核对启动项：路径失效或安装位置变化时自动修正。
- 写入失败时自动把开关恢复为关闭，并在 DSH 日志中输出原因。

## 兼容性

| 项目 | 要求 |
| --- | --- |
| 操作系统 | Windows 10 / 11 |
| DSH | Desktop **0.4.x**（`engines.dsh: ^0.4.0-rc.1`）；已针对 **0.4.0-rc.1** 实测 |
| Node.js | 仅开发/测试需要 24.22.3+；DSH 自带运行时已满足 |
| DSH 0.3.x | **不兼容**，DSH 会在安装时拒绝 |

## 安装

### 从 GitHub 安装

在 DSH 0.4 的插件管理入口选择从 GitHub 安装，填入：

```text
https://github.com/Fahaoxi/dsh-win-autostart
```

或者使用 DSH 命令行，把 `<profile>` 换成 DSH Desktop 正在使用的 profile 名：

```powershell
dsh plugin --profile <profile> add github:Fahaoxi/dsh-win-autostart
```

安装完成后重启 DSH Desktop。

### 从本地源码或发布包安装

在本仓库目录执行：

```powershell
dsh plugin --profile <profile> add .
```

也可以先 `pnpm pack`（或 `npm pack`），再安装生成的 `.tgz`：

```powershell
dsh plugin --profile <profile> add ./fahaoxi-dsh-win-autostart-1.0.1.tgz
```

## 使用

1. 打开 DSH Desktop 的 **设置 → 通用**。
2. 滚动到 **数据管理**，找到 **开机自动启动 DeepSeek Harness**，打开右侧开关。
3. 下次登录 Windows 时会自动启动 DSH Desktop。设置不会立即拉起第二个 DSH 窗口。

用命令提示符检查启动项：

```bat
reg query "HKCU\Software\Microsoft\Windows\CurrentVersion\Run" /v "DSH Desktop Autostart (dsh-win-autostart)"
reg query "HKCU\Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run" /v "DSH Desktop Autostart (dsh-win-autostart)"
```

开启后的值形如：

```text
DSH Desktop Autostart (dsh-win-autostart)    REG_SZ    "D:\DeepSeek Harness\DeepSeek Harness.exe"
```

第二条命令应显示 `REG_BINARY`，数据为 `02 00 00 00 00 00 00 00 00 00 00 00`。这是 Windows 任务管理器“启动应用”使用的启用标记；缺失、格式异常或被改成 `03 ...` 时，插件会在设置保存或下次启动时修复为启用。**不要用第三方优化工具禁用这一项**，否则 Windows 会在下次登录时跳过 DSH；重新打开 DSH 并保持插件开关开启即可修复。

## 关闭与卸载

在设置页关闭开关即可移除启动项和插件自己的 Windows 启用标记。**卸载插件前请先关闭开关**：如果直接卸载仍处于开启状态的插件，DSH 下次启动时不会再加载它，已写入的启动项需要手动清理：

```bat
reg delete "HKCU\Software\Microsoft\Windows\CurrentVersion\Run" /v "DSH Desktop Autostart (dsh-win-autostart)" /f
reg delete "HKCU\Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run" /v "DSH Desktop Autostart (dsh-win-autostart)" /f
```

卸载插件（先关闭开关）：

```powershell
dsh plugin --profile <profile> remove @fahaoxi/dsh-win-autostart
```

以上命令只操作名为 `DSH Desktop Autostart (dsh-win-autostart)` 的值，不会删除其他软件或用户自己创建的开机启动项。

## 工作原理与边界

- **只用一个启动项**：启动项位于 `HKCU\Software\Microsoft\Windows\CurrentVersion\Run`，值名为 `DSH Desktop Autostart (dsh-win-autostart)`，类型 `REG_SZ`，内容是用双引号包裹的 DSH Desktop 可执行文件绝对路径，不带额外参数。
- **显式登记为启用**：Windows 10/11 的任务管理器把每个启动项的开关状态保存在同名的 `HKCU\Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run` 二进制值里。插件开启时把自己的值写为 `02` + 11 个零字节（启用），并修复缺失、被禁用或非标准的内容；关闭时只删除自己的这个值，不碰其他启动项及其开关状态。
- **不修改 DSH 本体**：Host 插件使用 `@deepseek-ai/schemastery` 声明 `enabled` 持久化开关，通过 DSH 的配置与生命周期接口生效；浏览器端只调用 DSH 的 `configForms`，不直接访问 Windows 注册表。
- **可执行文件定位**：依次尝试 `DSH_WIN_AUTOSTART_EXE`、`PORTABLE_EXECUTABLE_FILE`、当前桌面进程路径，以及随包 Node / Electron 资源目录附近的 `DeepSeek Harness.exe`。无法唯一确定路径时不会写入猜测值，开关会恢复为关闭。
- **独立 CLI**：若 Host 运行在单独的 `node.exe` 下且找不到桌面安装目录，请设置 `DSH_WIN_AUTOSTART_EXE` 指向 `DeepSeek Harness.exe`，或直接在 DSH Desktop 中启用。
- **不是系统服务**：不会以 SYSTEM 权限运行，不会后台保活，也不会在未登录 Windows 时启动。它只负责登录后的常规启动项。
- **非 Windows 系统**：Host 会记录一条警告并保持空操作。

## 隐私

插件不联网、不收集遥测、不申请管理员权限，只读写自己的 DSH 配置和上面这一个 HKCU 启动项及其同名启用标记。

## 开发与验证

```powershell
npm run check   # 语法检查
npm test        # 单元测试 + 临时 HKCU 子键的真实 reg.exe 往返测试
npm pack        # 发布前自动运行 check 与 test
```

测试不需要安装依赖，使用 Node 内置测试运行器；非 Windows 平台会跳过注册表集成测试。

本项目在隔离的 DSH 0.4.0-rc.1 环境中完成了真实浏览器端到端验证：设置页默认关闭 → 点击开启 → 临时 HKCU 测试键写入带引号的 DSH 路径 → 刷新后开关与配置保持 → 点击关闭 → 注册表值移除 → 刷新后保持关闭。测试**没有写入真实用户的 `Run` 启动项**。

```text
index.js               Host 插件：配置声明、失败回滚、启动时同步
lib/autostart.js       可独立测试的路径解析、reconcile 与 reg.exe 封装
client.js              Web 设置页开关（无构建步骤的纯 JS）
cordis.patch.yml       DSH 组合包入口
locale/*.json          插件元数据（中/英）
test/                  单元与注册表集成测试
```

开发时可用环境变量 `DSH_WIN_AUTOSTART_EXE` 固定目标程序路径，用 `DSH_WIN_AUTOSTART_REGISTRY_KEY` 把读写重定向到 `HKCU` 下的测试子键。正常使用无需设置它们。

## 常见问题

**开关打开了，但现在没有弹出 DSH？**  
这是登录启动项，不是立即启动按钮。注销 Windows 后重新登录即可验证。

**开关打不开或提示未保存？**  
在 DSH 日志中搜索 `[dsh-win-autostart]`。常见原因是独立 CLI 环境找不到桌面主程序，或 `reg.exe` 被安全软件/组策略拦截。

**移动了 DSH 安装目录？**  
先手动启动一次 DSH Desktop；插件启动时会发现旧路径并更新为自己的启动项。

**DSH 更新后失效？**  
确认 DSH 版本仍是 0.4.x 且插件已启用；如果 0.4 插件接口发生变化，请提交 issue 并附上 DSH 版本与 `[dsh-win-autostart]` 日志。

## License

[MIT](LICENSE)
