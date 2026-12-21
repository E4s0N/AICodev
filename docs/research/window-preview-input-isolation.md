# Wails WebView2 单窗口输入隔离实验（2026-12-19）

**结论（C1 / C2 使用）**：在 Wails v3.1.0 + WebView2 159.0.4402.55 的 Windows 模板上，**向 WebView2 的 `Chrome_WidgetWin_1` 子窗口定向 `PostMessage`** 能在目标被遮挡、非前台时完成点击、拖动、文本输入与回车提交；页面状态按预期更新，且前台保持在另一个窗口。鼠标滚轮是例外：目标被遮挡时 `WM_MOUSEWHEEL` 不滚动，目标在前台（或虽非前台但未被遮挡且指针位于目标上）时才滚动。UI Automation 可以读取完整网页无障碍树并调用控件/设值/滚动，但所有会改变页面的操作都把目标窗口带到前台。真实鼠标 `SendInput`/`mouse_event` 在遮挡与焦点竞争下会误投到前台窗口，不能作为通用单窗口控制方案。

因此 C1 的窗口定向路径**有条件通过**：C2 只应使用目标窗口定向消息，不应使用系统级输入；并且 C2 必须自己执行前台、弹窗、几何与租约门控——原始消息不会自动阻止在遮挡、失焦或原生弹窗出现后继续操作旧页面。若不能接受这些约束，通用单窗口模式应退回只读（见计划 §6.3）。

## 环境与对象

- 2026-12-19 02:48–03:02（Asia/Shanghai），Windows 11 IoT 企业版 LTSC 10.0.26100，屏幕 1620×680。
- 目标：Wails v3.1.0 模板 `hello-world-go` 的新开发实例（`wails3 task dev`），`Desktop Template`，PID 11532，顶层 HWND 199110（类 `WailsWebviewWindow`），窗口 1040×640 位于屏幕 (80,10) 进行消息坐标实验。
- WebView2 子窗口（同一窗口矩形）：`Chrome_WidgetWin_1` HWND 5047936、`Chrome_RenderWidgetHostHWND` HWND 198610、`Chrome_WidgetWin_0` HWND 198602、`Intermediate D3D Window` HWND 722868。
- **C2 复测补充（2026-12-19）**：对另一 Wails 实例（顶层 HWND 2821312）枚举父子关系，子窗口实际是嵌套的：`Chrome_WidgetWin_0`（724164）→ `Chrome_WidgetWin_1`（265446）→ `Chrome_RenderWidgetHostHWND`（199912，同级另有 `Intermediate D3D Window` 199932）。`Chrome_WidgetWin_1` 不是顶层的直接子窗口，`FindWindowExW(parent, 0, className, 0)` 直接按类名查会返回 0；C2 用 `FindWindowExW(parent, after, null, null)` 枚举直接子级并做广度遍历，才稳定找到输入子窗口。类名与层级可能随 WebView2 版本变化，不应假定固定深度。
- 先前的 Wails 窗口在本轮前为空白（此前被强制显示后 WebView2 未重绘）。对 `main.go` 写入相同内容触发 watcher 重建后得到 PID 11532 / HWND 199110，界面正常；实验结束后恢复原页面，手机自动重连预览显示真实界面（`Live since 3:02:35 AM`，916×536），随后结束预览。
- 临时探针：把 `hello-world-go/frontend/src/pages/WorkspacePage.tsx` 临时换成 C1 探针页（未提交，实验后按原文件恢复，`hello-world-go` `git status` 干净）。探针提供：`C1 increment` 计数按钮、`C1 text input`（受控 input）与 `C1 submit` 表单、`C1 drag pad`（记录 down/moving/up 与坐标/移动次数）、`C1 scroll area`（显示 scrollTop）、`C1 file input`（原生文件选择器）。
- 干扰窗口：本次实验启动的 `cover.txt - 记事本`（PID 19424）与 WinForms `C1 Cover Counter`（PID 13156，标题带点击计数）用于遮挡/前台/竞争测试；结束后均已关闭。
- 输入助手为临时 PowerShell/C# 脚本（`%TEMP%\aicodev-b3-e2e\c1`，未入库）：UIA（`System.Windows.Automation`）、`PostMessage` 点击/拖动/滚轮/字符、真实 `SetCursorPos`+`mouse_event`、线程编排的“检查→被抢前台→注入”竞争。原始截图/日志留在临时目录，未提交。

## 结果

### 1. UI Automation

对 HWND 199110 调用 `AutomationElement.FromHandle`，即使 Wails 被 Notepad 完全遮挡也能读到 Chromium 网页内容：

- 文档 `RootWebArea` 支持 Value/Scroll/Text；`工作区`/`设置` 为 Hyperlink（Invoke/Value）；`折叠侧栏` 为 Button（ExpandCollapse）；设置页的 `跟随系统`/`浅色`/`深色` 为 Toggle Button，开关为 Value+Toggle；探针的 `C1 text input` 为 Edit（Value/Text），`C1 scroll area` 为 Group（Scroll）。
- **只读查询**（枚举/读 Current/BoundingRectangle）：在 Notepad 前台且完全覆盖 Wails 时，执行后前台仍是 Notepad；不抢焦点。
- **动作**：以下每个操作都在 Notepad 为前台、完全遮挡 Wails 时发出，动作确实落在 Wails：
  - Invoke `设置`：页标题从 `工作区` 变为 `设置`；随后 Invoke `工作区` 可返回。
  - Invoke `C1 increment`：计数从 2 变 3。
  - Toggle `深色`：Toggle 状态 Off→On，界面进入深色；之后 Toggle `跟随系统` 恢复。
  - ScrollPattern `C1 scroll area`：V 从 0% 到 25.47%，页面 `scrollTop` 从 0 到 121。
  - ValuePattern.SetValue `C1 text input` 为 `uia hello`：受控输入与 React 状态更新为 `"uia hello"`。
- 但上述**每一个动作都把前台窗口变成 `Desktop Template`**（Notepad 不再前台）。只读不会，动作会。结论：UIA 动作对目标不误投，但会主动抢前台，不能作为后台输入方案；只能作为本机前台/诊断辅助。

### 2. 窗口定向 PostMessage（主要发现）

以下均在 Notepad 为前台、完全覆盖 Wails 时发送；发送后前台仍为 Notepad。

- **点击命中**（先通过 UIA 读取 `设置` 的屏幕中心，再用 `ScreenToClient` 转换；按钮消息的 lParam 为 client 坐标）：

  | 目标 HWND                            | 结果（`工作区`→`设置`） |
  | ------------------------------------ | ----------------------- |
  | 顶层 199110 `WailsWebviewWindow`     | 不导航                  |
  | 5047936 `Chrome_WidgetWin_1`         | 导航到设置              |
  | 198610 `Chrome_RenderWidgetHostHWND` | 导航到设置              |
  | 198602 `Chrome_WidgetWin_0`          | 不导航                  |
  | 722868 `Intermediate D3D Window`     | 不导航                  |

  重置导航用发往 5047936 的 `工作区` 点击完成。向 5047936 的 `C1 increment` 连续发送两次 `WM_MOUSEMOVE → WM_LBUTTONDOWN → WM_LBUTTONUP`，计数从 0 到 1 再到 2，每次序列恰好一次，没有重复触发。

- **拖动**：向 5047936 发送 `WM_MOUSEMOVE → WM_LBUTTONDOWN → 5×(WM_MOUSEMOVE, wParam=MK_LBUTTON) → WM_LBUTTONUP`，屏幕起点 (320,458)、终点 (480,478)，拖拽垫屏幕矩形 (296,413,280,90)。页面从 `phase=idle x=0 y=0 moves=0` 变为 `phase=up x=184 y=65 moves=5`（与相对坐标 (24,45)→(184,65) 一致）。
- **文本输入与提交**：向 5047936 点击 `C1 text input` 聚焦（前台保持 Notepad），再逐字符发 `WM_CHAR` `postmsg`，已由 UIA 设置的文本从 `uia hello` 追加为 `uia hellopostmsg`；随后发送 `WM_KEYDOWN VK_RETURN → WM_CHAR 0x0D → WM_KEYUP`，`C1 submitted` 从 `(none)` 变为 `uia hellopostmsg`。整个过程前台仍是 Notepad。
- **滚轮**：
  - Wails 被 Notepad 完全遮挡且为后台（即使把真实鼠标指针移到目标区域）：向 5047936、198610、198602、199110 发 `WM_MOUSEWHEEL`（lParam 为屏幕坐标，delta=-240）均不滚动（V 保持 0%）。把 Wails 置前台后，同样消息依次使 V 从 25.47% 到 67.58% 再到 100%，页面 `scrollTop` 到 475。
  - 若 Wails 仍为后台但没有被遮挡（Notepad 移到右侧不重叠，前台仍是 Notepad），真实指针位于 Wails 滚动区时，向 5047936 发 `WM_MOUSEWHEEL`（+240）可使 V 从 100% 降到 57.89%。说明滚轮命中与指针所在位置的窗口/遮挡有关（推断为 Chromium 的命中测试），不要假设与点击同一套条件。
  - 作为对照，UIA ScrollPattern 在完全遮挡时能滚动，但会把目标带到前台（见上节）。
  - **C2 复测补充（2026-12-19）：** 即使目标 Wails 在前台，本地置顶 Sharing 窗口覆盖的屏幕点上的 `WM_MOUSEWHEEL` 仍不产生页面 wheel；未覆盖的滚动区屏幕点可以。故“目标在前台”不是充分条件，命中屏幕点还必须未被其他置顶窗口覆盖。详见 [Android 模拟器多指注入与 C2 边界复测](./window-preview-multitouch-e2e.md)。
- **原生弹窗**：向 `C1 file input` 发送定向点击后，窗口枚举出现 `#32770` 标题 `打开` 的窗口（HWND 265014，PID 17844，矩形 80,10–890,490；这是 Wails 页内 `<input type="file">` 打开的系统文件选择器）。在该弹窗仍存在时，再向旧的 5047936 发送 `C1 increment` 点击，页面计数仍从 4 增加到 5。之后对弹窗 HWND 发 `WM_CLOSE` 关闭。该轮目标本来已不在前台（前台为另一个 Chrome 窗口且被顶层计数器窗口遮挡）；关键结论是：**定向消息不会自动因失焦或弹窗而停止，门控必须由 C2 实现**。

### 3. 系统输入与焦点竞争

- 真实鼠标（`SetCursorPos` + `mouse_event`）在 Wails 被 `C1 Cover Counter [1]` 完全覆盖且该窗口为前台时，点击 Wails `C1 increment` 的屏幕坐标 (426,154)：计数器窗口从 [1] 变 [2]，Wails 计数保持 3。把 Wails 置前台后再点同一坐标：Wails 计数 3→4，计数器保持 [2]。
- **TOCTOU 竞争**：用线程编排，主线程 t0 检查 `GetForegroundWindow() == Wails HWND`（满足，输出 `guard satisfied=True fg='Desktop Template'`），计划在 700 ms 后向 Wails 坐标注入真实点击；另一线程在 t+250 ms 将 `C1 Cover Counter [2]` 置顶/置前台并点击它（使其变成 [3]）。700 ms 时注入执行，此时前台已是 `C1 Cover Counter [3]`，点击落到计数器窗口并使其变成 [4]；Wails 计数保持 4。**前台检查与系统输入之间存在可被利用的竞争窗口，并已实测误投。**

## 对 C2 的约束（建议）

1. **不使用系统级输入**（`SendInput`/`mouse_event`/`keybd_event`）实现远程控制；只向已批准目标窗口的、经核验的 WebView2 子 HWND 发定向消息。若某目标无法解析出受支持的子窗口，则该目标只读或本地处理，不回退到系统输入。
2. 每次会话开始和几何/目标变化时，重新核对 `projectId + sourceId(HWND) + processPath + processStartTimeMs`（C3 已实现的部分），再解析并验证目标进程下的 `Chrome_WidgetWin_1`/`Chrome_RenderWidgetHostHWND`。子窗口不唯一、缺失或进程重启时禁用控制；不要缓存旧 HWND。
3. **门控必须由 C2 做**：每次注入前核对目标仍为前台、没有验证过的原生弹窗/其它所属 HWND、窗口可见且未最小化、租约有效；失焦、弹窗、最小化、几何变化或用户接管时停止注入、丢弃队列、释放按下的键/按钮。原始定向消息在遮挡/后台/弹窗时仍能到达旧页面（已实测），不能拿“消息只发给目标”当作焦点/弹窗策略。
4. **滚轮**：只在目标前台/可见时发送；前台模式下可工作。目标被遮挡/后台时不要用 UIA Scroll 代替（会抢前台）；若产品要求后台可用滚动，需要另立实验。方向键/PageDown 未测。
5. **坐标**：按钮/拖动消息用目标子窗口 client 坐标（`ScreenToClient`）；`WM_MOUSEWHEEL` 的 lParam 用屏幕坐标。先从实际捕获几何与目标窗口 client origin 计算，再验证；不要假设子窗口与顶层窗口原点一致。本次实验窗口位于 (80,10)、未跨屏/缩放，负坐标显示器、125%/150% DPI、标题栏/阴影偏移仍待验证。
6. **首版键集**：先限定 ASCII 字符、Enter、基础点击/拖动；修饰键、退格、Tab、右键、双击、悬停、IME/中文、剪贴板、文本选择与指针超出拖拽区等均未测，不应默认发布。`PostMessage` 返回成功不代表页面已收到，C2 仍应以画面/状态验证为准。

## 未验证与限制

- 仅一个 Wails v3.1.0 模板、一个 WebView2 版本 159.0.4402.55、一个 1620×680 单屏、100% 缩放的桌面会话；`Chrome_WidgetWin_1`/`Chrome_RenderWidgetHostHWND` 类名与命中行为可能随 WebView2 版本/应用框架变化。非 Wails 的 WebView2 应用、Electron 目标、原生 Win32 控件未测试。
- 只验证了单一目标的点击、拖动、文本、Enter、滚轮与一个文件选择器弹窗；未覆盖多显示器/DPI、触控板惯性、右键/中键、双击、粘贴/复制、拖到窗口外、键重复、输入法组合、锁屏/安全桌面、管理员提权界面。
- 未测 WebView2 子窗口在窗口 resize、设备缩放变化或 WebView2 崩溃/重建后的重新解析；应在 C2 实现并覆盖。
- 原始消息不受 UIPI 限制以外的 OS 隔离保护；仍须遵守计划 §6.3 的禁止提权界面/安全桌面范围。UIA 动作会改变前台这一点仅在当前 Chromium/WebView2 上观察到。

## 复现要点

1. 启动 `hello-world-go` 的 `wails3 task dev`（本环境需先让空白窗口恢复时，用相同内容重写 `main.go` 触发 watcher 重建）。
2. 用临时探针页替换 `WorkspacePage.tsx`（保留备份，实验后恢复）；将 Wails 窗口移到全屏可见位置（本次 (80,10) 1040×640）。
3. 用 PowerShell 7 + `UIAutomationClient` 读元素矩形与状态；用 `PostMessage` 向 `Chrome_WidgetWin_1`（5047936）发 client 坐标的按钮/拖动消息、屏幕坐标的 `WM_MOUSEWHEEL`、`WM_CHAR` 与 `VK_RETURN`；遮挡与前台用另一个 Notepad/WinForms 窗口控制。
4. 每次操作后从 UIA 读取 `page-title`、计数、`C1 text`/`C1 submitted`、滚动区 ScrollPattern、`C1 drag` 与前台窗口标题核对；实验后恢复 `WorkspacePage.tsx`，确认 `hello-world-go` 工作区干净。
