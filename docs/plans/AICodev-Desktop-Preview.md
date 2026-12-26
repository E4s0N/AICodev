# AICodev 移动端桌面应用预览与交互调试

**2026-12-20 当前实现（Windows + Android）**

共享状态和窗口选择已移入 AICodev 主界面。具备查看和控制权限的手机可直接操作唯一匹配且通过验证的 Wails WebView2 项目窗口。控制租约为 5 分钟。以下较早的验收记录中，独立弹窗、二次确认和必须保持前台的描述仅代表当时行为。

模拟器实测：另一测试窗口完全覆盖目标时，手机点击输入框并发送 `T3bg`，目标逐字收到输入，电脑前台窗口保持不变。已验证释放、恢复控制和桌面停止共享。该模式只采集和操作单个窗口，不创建系统显示器。目标须保持打开。

**最小化时继续操作（2026-12-20 已在 Android 模拟器验收）**。对具备控制权限且已核验的 Wails WebView2 窗口，桌面端保存窗口位置，临时解除系统最小化并移到所有显示器以外，使 WebView2 持续渲染。手机可在目标已最小化时直接连接，或在共享中最小化后继续切换设置页和工作区。在电脑上重新激活目标会使其回到原位置。若未重新激活，结束共享会恢复最小化状态和原位置。关闭到托盘、锁屏和不支持的窗口仍按暂停策略处理。

**开发设计提案 v0.1 · A2 模拟器接收验收通过，真机待验收 · B1 只读协议与服务端已实现 · B2 桌面宿主与本地选窗已实现 · B3 移动端只读查看器、入口与权限/标签已实现并通过模拟器端到端验证 · 自动预览目标与记住窗口授权增量已实现并通过模拟器端到端验证 · B4 已修复目标窗口隐藏/恢复暂停并通过模拟器验证，完成 30 次连续开关、5 分钟空闲基线、30 分钟长时会话与 Session timed out 终态（其余回归项待补） · C3 已补窗口进程身份、多实例歧义与受管任务重建首版（Go 重编译后 App restarting 自动重试并恢复只读、控制重新批准，瞬时请求失败 120 秒预算内续试，真实断网后本机重新批准可自动回 Live，纯 request internal_error 注入下保持 App restarting 并续试回 Live，超过 120 秒预算则停止续试并回落错误卡；完整边界待补） · C1 已完成 Wails WebView2 输入隔离首轮实验（窗口定向可行，系统输入不可用） · C2 控制租约、定向输入与移动手势首版最小闭环已通过模拟器验收（点击/滚动/拖动/文本、失焦/断连不误投不卡键；共享窗及其他应用置顶窗遮挡点的滚轮自动回退与本地缩放/平移已补，Unicode 提交文本已通，双击（真实双点按→detail=2 + dblclick）已通，悬停（非拖拽单指移动→buttonless pointer.move→DOM mouseenter/move）已通，平板横屏布局变化保持查看中心已验，Ctrl/Shift 点击、滚轮、拖选和 Android 测试输入法组词已验，Gboard 中文候选、Alt/键盘修饰键、多屏前台竞争等扩展边界待补；手机预览页手动横屏和收起工具栏已通过 Android 模拟器验收） · 首个验证项目为 hello-world-go**

| 决策项     | 推荐方案                                                                                          |
| ---------- | ------------------------------------------------------------------------------------------------- |
| 第一项交付 | Android 上实时查看 Windows 主机选定的单个应用窗口，电脑和手机都能结束共享                         |
| 第二项交付 | 独立授权后，允许在可验证的目标范围内点击、滚动、拖动和输入文字                                    |
| 运行位置   | 由 Windows 运行真实的桌面二进制，手机接收画面，继续使用 AICodev 对话和终端                        |
| 集成位置   | AICodev Desktop 提供窗口能力，AICodev Server 管理会话，移动端提供查看器。业务项目无需引入远控 SDK |
| 传输       | 已认证的 AICodev 连接承载命令和信令，WebRTC 承载视频。可配置 STUN/TURN，优先直连                  |
| 暂不做     | 整机无人值守控制、系统登录、文件传输、剪贴板同步、音频、录像、自动向模型发送画面                  |
| 首要风险   | 采集区域与输入区域不一致、重启后绑定错误窗口、远程网络有信令却没有媒体                            |

本文区分现有实现、拟新增能力和需要实验确认的假设。除下列已验证项外，接口名、性能阈值和排期均为提案。

### A1 实验记录 · Windows / Electron 44.12.2

在 Go 项目运行 `wails3 task dev` 后，回到 AICodev 仓库根目录运行 `vp run dev:window-preview`。点击“选择窗口”，选择 **Desktop Template**。按 Esc 或点击“停止预览”清屏。实验窗口关闭后，原应用继续运行。

[实验入口](../../apps/desktop/src/windowPreviewLab/main.ts) 独立于常规桌面构建，界面暂用中文。选择窗口后默认只在本机显示，点击“连接手机”才发起 A2 邀请。当前选择器仅显示标题，遇到重名窗口请先关闭多余实例。进入产品前仍需增加进程身份校验与本地授权。

| 验证项     | 结果与边界                                                                                                                               |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| 原始视频轨 | 对指定 Wails 窗口运行独立采集探针 600 秒，音轨 0，结束后轨道为 ended。该探针验证原始轨道，未覆盖整个查看器的长时间运行                   |
| 遮挡       | 使用洋红色窗口覆盖部分区域约 5 秒，按秒抽样的 96 × 54 图像中未检出标志色。此结果不能证明所有遮挡场景均安全                               |
| 位置与尺寸 | 单屏移位、调整尺寸并恢复，视频从 800 × 534 变为 780 × 534 后回到原尺寸                                                                   |
| 最小化     | 原始轨道可能保持 live 并停留在旧帧。实验查看器在采集期间每秒查询一次窗口列表，不请求缩略图。实测最小化后清屏并结束轨道，恢复后需重新选择 |
| 退出与取消 | Electron 集成探针验证真实窗口播放、手动停止、清除视频源、再次选窗并取消。拒绝请求使用 null，空对象在该 Electron 版本会抛出异常           |
| 尚待验证   | 跨显示器、混合 DPI、同名窗口与句柄复用、锁屏、长时间资源占用、独立 UI 评审。A2 的模拟器视频播放已验收，真机与网络测试尚未完成            |

### A2 实验记录 · Android 开发客户端与 WebRTC

1. 在仓库根目录运行 `vp run mobile:emulator`。模拟器脚本会添加 TCP 9471 反向转发。真机通过 USB 使用 `adb -s <设备序列号> reverse tcp:9471 tcp:9471`。本实验只适用于可信本机及已授权的开发设备。
2. 确保开发客户端与项目匹配，首次升级至本版本需要重启 Metro 以加载新增脚本映射。在 `apps/mobile` 运行 `vp run dev:client`，在 AICodev Dev 中打开该开发服务器。使用 ADB 转发时填写实际的 `http://127.0.0.1:<Metro 端口>`。
3. 在 Android 开发菜单中选择 **Window Preview Lab**。在电脑的 A1 实验窗口选择 Desktop Template，点“连接手机”，将显示的 8 位一次性码输入手机并点“开始观看”。连接码有效期 2 分钟，连续输错 5 次即作废。此码独立于 AICodev 环境配对码。
4. 手机可放大、平移或退出。电脑点“断开手机”保留本机预览，点“停止预览”同时停止本机采集。重新连接需申请新码。单次媒体连接上限 30 分钟。

**技术边界。** [临时信令入口](../../apps/desktop/src/windowPreviewLab/signaling.ts) 仅在邀请期间监听 127.0.0.1:9471，交换一次 SDP 后关闭。视频通过 WebRTC 直连，ADB 只转发信令。未配置 STUN、TURN 或公网服务。主机端关闭 Chromium 的 `WebRtcHideLocalIpsWithMdns` 特性，让 answer 公布真实网卡候选；否则 Android 模拟器经 NAT 无法解析主机的 `.local` 候选，会停在“已配对，等待视频首帧”。该实验只面向受信本机设备，SDP 会向已配对手机暴露主机的局域网/虚拟网卡地址，主机防火墙需允许 Electron 接收 UDP。AICodev 手机端当前锁定竖屏（平板才允许横屏），本次模拟器验收为竖屏。看到“已配对”却收不到首帧时，优先检查 ICE 可达性和主机防火墙。该实现不使用正式 AICodev 账号、项目权限或凭据，不作为生产接口。无音频、输入和聊天附件传输。

**已验证（Electron 上下文）。** Android 开发包编译通过。本机两个 Electron 上下文分别运行 Wails 窗口发送端和[移动 WebView 接收脚本](../../apps/mobile/src/features/development/window-stream.browser.ts)。收到 800 × 534 的 VP8 视频，ICE 本地候选为 host，单次首帧测量为 2173 ms，验证了放大、停止后清屏、错误码返回 401、第五次错误后关闭监听及取消邀请。该数据不代表 Android 实测或 P95。

**已验证（Android 模拟器，2026-12-18）。** 在 ADB 连接的 Medium_Phone_API_37.0（`sdk_gphone64_x86_64`，Android 17，1080 × 2400，WebView Chrome 145.0.7632.218）上连接 Windows 主机 TK-WinPC（Electron 44.12.2，有线网卡 192.168.1.3）；ADB reverse 只转发信令 9471。开发菜单可打开 Window Preview Lab，WebView 来源为 `http://127.0.0.1:9471/`，origin 一致且为安全上下文。修复 mDNS 候选后连续完成 7 次接收：首帧 498–1099 ms，其中六次 912 × 608 为 1099/593/570/623/696/498 ms，重建后 800 × 534 一次为 499 ms；全部协商 video/VP8，answer 公布 192.168.1.3 与全局 IPv6 候选，实际选中 Android NAT 后的 local prflx ↔ 主机 UDP host（192.168.1.3），RTT 2–7 ms。放大后视频元素由 411 增至 823 CSS px，手势将横向滚动从 0 移到 386 px，恢复适应窗口后回到 0。输入错误连接码提示“连接码错误，请重试”，连续 5 次后主机关闭监听并显示“验证码错误次数过多”；邀请不消费约 2 分钟后显示“连接码已过期”。退出或退后台后页面销毁；按 HOME 后 5.5 s 主机显示“手机已断开”并释放 UDP，回到前台时 Lab 已关闭，再次邀请可重连。主机操作 Wails 的“工作区/设置”后手机画面同步更新。约 21 分钟连接的 10 分钟采样窗口内，帧数 1593 → 2367、丢包 0、NACK/PLI 0、RTT 2–4 ms；静态窗口约 1–2 fps，内容变化时升至 8–15 fps，丢帧 4/2371；Android 应用 PSS 约 1192 → 1199 MB，WebView sandbox PSS 约 103–105 MB，主机 Electron 进程组工作集约 694–700 MB、qemu 约 3608–3638 MB，未见持续增长。主机点“断开手机”保留本机预览并显示“手机已断开”，旧码再次提交返回“无法连接”；点“停止预览”清空本机采集，手机约 5.6 s 后显示“媒体连接已断开，请重新申请”。

**待验收。** 真机同局域网与弱网（Wi-Fi/蜂窝、路由器隔离、防火墙）、真机横竖屏与大字体/安全区、30 分钟会话上限、连续 30 次开关、不同网络的候选类型与编解码、TURN/跨网和多观看者；本轮模拟器首帧仅有 7 个样本，不代表 P95，也不能替代真机结果。2026-12-18 决定：真机验收仍待补，先实现 B1 的契约与服务端（见下）；真机结果仍决定是否进入 B2。实验界面尚未接入多语言和常规项目入口。

### B1 实现记录 · 只读协议与服务端（2026-12-18）

只读链路的契约、权限与服务端状态机已落地；B2 补齐桌面宿主（见下），B3 补齐手机端入口、查看器与权限/标签（见下），真机验收仍待补。

- **契约与命名。** 新增 [windowPreview.ts](../../packages/contracts/src/windowPreview.ts)，线上方法收敛为 `windowPreview.capabilities/request/subscribe/signal/stop`，避免与现有网页预览的 `DesktopPreviewBridge` 重名；权限名仍按计划使用 `desktop-preview:view` 与 `desktop-preview:control`。`request` 返回完整会话快照（`sessionId` 同时是申请标识），`signal` 只上行 offer/ICE，宿主 answer/ICE/reject 通过 `subscribe` 事件下行；`stop` 仅接受 `sessionId`，方便失权后按只读权限清理。环境能力新增可选 `windowPreview`。
- **服务端。** [WindowPreviewService](../../apps/server/src/windowPreview/WindowPreviewService.ts) 在内存中管理单活跃会话，串行化请求、审批、信令与清理；实现 60 秒等待与 30 分钟查看上限、几何版本、查看者/宿主独立序号、SDP 64 KiB、ICE 4 KiB、每代 8 个 SDP 与 128 个候选、保留 32 个已结束会话。宿主失联、协议错误、不同宿主实例重连、查看者 WebSocket 关闭或撤权时，都会结束会话并通知订阅者；宿主仍在线时尽力通知其停止采集。
- **权限。** `desktop-preview:view` 覆盖请求、订阅与信令；`stop` 只要求项目读取权限并由服务端核对会话归属；`capabilities` 只要求读取权限。两项预览权限仅进入管理会话，不加入标准、访客、公开链接或 MCP 授权；旧会话不会因原有 orchestration 权限自动获得。配对与权限列表的可见入口、升级授权提示和 i18n 已由 B3 补齐（见下）；旧连接仍显式提示权限不足。
- **宿主通道。** B1 定义与传输无关的本地 NDJSON 通道及协议握手，写入时服务端生产层使用不可用占位；B2 已接入 Electron 宿主、fd 8/9、本地选窗与采集（见下）。B1 不新增可被远程调用的宿主注册/批准 RPC，也不实现宿主租约或会话内目标切换。
- **交付边界。** B1 只交付协议与服务端；B2 补齐桌面宿主与本地选窗，B3 补齐移动端入口、WebRTC 查看器、重连与配对/升级 UI（均见下）；`desktop-preview:control` 在 C2 前不开放方法；C2 控制与 A2 真机验收不在 B1 范围。
- **验证。** [WindowPreviewService 测试](../../apps/server/src/windowPreview/WindowPreviewService.test.ts)（10 个）覆盖审批、超时、信令、限制、归属、宿主失联、宿主写失败、协议错误、查看者断开与迟到消息；[WindowPreviewTargets 测试](../../apps/server/src/windowPreview/WindowPreviewTargets.test.ts) 验证项目与线程归属；`RpcAuthorization.test.ts` 与 `auth.test.ts` 覆盖方法权限、清理权限及旧授权不自动扩展；`vp run check` 覆盖全部改动路径。完整 `ServerEnvironment.test.ts` 在本机 Windows 上仍有一个既有的符号链接权限失败，与本改动无关；含新增能力断言的用例单独通过。

### B2 实现记录 · 桌面宿主与本地选窗（2026-12-18）

桌面端已通过 fd 8/9 接入宿主通道，并实现独立的本地审批、选窗与采集窗口；手机端查看器、设备标签与权限入口由 B3 补齐（见下）。B2 的验收边界是桌面侧拒绝/撤销立即生效、采集页无通用 IPC、线上没有批准 RPC。

- **宿主通道与启动。** [desktopBootstrap](../../packages/contracts/src/desktopBootstrap.ts) 新增可选 `desktopWindowPreviewFd` / `desktopWindowPreviewControlFd`；桌面主启动配置传入 fd 8（宿主→服务端 events）与 fd 9（服务端→宿主 commands），WSL 后端不传，旧桌面/旧服务端组合下服务端 [WindowPreviewHostChannel](../../apps/server/src/windowPreview/WindowPreviewHostChannel.ts) 回退为不可用。桌面 [DesktopBackendManager](../../apps/desktop/src/backend/DesktopBackendManager.ts) 为子进程加入两个 fd，把 `WindowPreviewHost` 的事件流入 fd 8、从 fd 9 读取命令并交给宿主；[DesktopBackendPool](../../apps/desktop/src/backend/DesktopBackendPool.ts) 传递该依赖。
- **宿主与安全边界。** [WindowPreviewHost](../../apps/desktop/src/windowPreview/WindowPreviewHost.ts) 管理单活跃会话与本地审批/采集状态；Electron 细节隔离在 [WindowPreviewHostElectron](../../apps/desktop/src/windowPreview/WindowPreviewHostElectron.ts) 的端口适配器中。审批窗口使用独立内存 partition（`window-preview-host`）、沙盒、上下文隔离、禁用 Node 集成和独立最小 preload。页面由专用安全协议 `aicodev-window-preview://preview/` 提供：实测 `data:` URL 在 Electron 44 中不是安全上下文，`navigator.mediaDevices` 为 `undefined`，因此不能用于 `getDisplayMedia`；该协议在启动前注册为 `standard`/`secure`，处理器只注册在采集窗口自己的 session 上，只对 `/` 返回页面 HTML。窗口不注册全局 `ipcMain`，只按窗口注册 3 个 invoke 与 10 个 send 通道（含审批就绪通知，B3 时为 8 个，增量加入 `forget`）；适配器只接受 `event.sender === contents && event.senderFrame === contents.mainFrame` 的调用。页面只拿到随机候选 token，拿不到 OS source id；允许采集前重新枚举并核对 `id + name`，且仅接受主框架、只要视频、不要音频且在审批阶段的请求；除**已记住窗口的自动批准会话**（`autoApproved`，见下文增量记录）外，还要求真实用户手势。权限处理器只允许本窗口的无音视频类型 `media` 请求；导航、弹窗和 webview 一律拒绝，并阻止页面覆盖宿主设置的窗口标题。审批页所有可见文案由主进程经 i18n 传入，页面不硬编码可翻译文案。
- **审批、采集与回收。** [WindowPreviewPage](../../apps/desktop/src/windowPreview/WindowPreviewPage.ts) 与 [windowPreviewPage.js](../../apps/desktop/src/windowPreview/windowPreviewPage.js) 实现选窗/刷新/拒绝/允许、`getDisplayMedia`、answer/ICE/拒绝、共享状态、静音/结束、停止与 Escape 流程；[preload](../../apps/desktop/src/window-preview-preload.ts) 只暴露窄的 `windowPreviewHost` 桥。answer 等待 ICE gathering 完成（上限 10 秒），不接受多视频或音频 offer；页面只在内存中保留候选与 ICE，离开时仅做本地清理。宿主在采集就绪后发出 `decision approved`，把窗口缩为 `420×340`、置顶、居中并改标题为 `Sharing <label>`；每 2 秒检查目标 source 是否仍可枚举，缺失时发送 `ended window_closed` 并关闭窗口。桌面拒绝、关闭窗口、服务端 `cancelRequest`/`stop`、协议错误、页面加载失败和宿主通道断开都会清理采集轨与窗口；服务端主动停止只关本地窗口，不重复发送结束事件。采集轨本身处于 live 时仍可能出现窗口最小化后的旧帧，静音/遮挡与最小化行为留 B4 实测。
- **展示与身份限制。** 远程名称取窗口标题最后一个 `-` / `–` / `—` 分隔段并截断到 120 字符，完整标题只在本机页面显示；这是展示启发式，不是窗口身份校验，同名替换、句柄复用和进程启动时间核对仍归 C3。B2 时查看器设备标签显示通用“已配对设备”，`request` 尚未携带稳定设备标识；B3 已通过配对会话标签补充并保留旧客户端缺省行为（见下）。审批页暂不展示 `mode`/会话 ID；桌面主动发起共享与远程取消审批未包含在 B2。
- **验证（桌面与服务端）。** 桌面端 `windowPreviewPage.test.ts`（18 个 jsdom 用例）、`WindowPreviewHost.test.ts`（5 个宿主机端口用例，含拒绝/取消/关闭、授权、信令、协议错误、采集失败恢复与 2 秒存活检测）、`ElectronProtocol`/`DesktopPreReadyPlatform` 回归、后端 fd 8/9 路由与配置测试，共 9 个测试文件 **62 个用例通过**；服务端 `WindowPreviewService`、`WindowPreviewTargets`、CLI 配置与 `RpcAuthorization` 共 4 个文件 **53 个用例通过**。`vp run check` 覆盖全部 B2 改动路径；`vp run i18n:check` 通过（11 个桌面语言目录；中文文案已补，其余语言暂回退英文）；`vp run build:desktop:bundle` 4/4 成功，产物包含 `dist-electron/window-preview-preload.cjs` 与包含页面脚本的 `main.cjs`。另以隔离 `--base-dir` 启动构建后的 `apps/server/dist/bin.mjs --mode desktop --no-browser` 冒烟，确认无桌面宿主 fd 时完整服务端层能正常监听；该检查发现并修复了 `layerWindowPreview` 被错误挂成 runtime core 依赖、导致启动时缺少 `ProjectStoreV2` 的问题。
- **真实 Electron 验证（Windows / Electron 44.12.2）。** 用独立临时 Electron 夹具直接驱动真实宿主、页面与 preload（不接数据库和 live `~/.aicodev/userdata`，结束后删除夹具与隔离 profile）：启动记事本目标窗口，真实页面先在拒绝流程发出 `decision approved:false` 并关闭；再选窗、允许，经真实 `getDisplayMedia` 得到记事本视频，发出 `decision approved:true`（label `记事本`，geometry `1280×608`），共享页读到 live MediaStream 轨（readyState 4，预览 `738×608`），窗口标题为 `Sharing 记事本`、置顶、居中并缩为 `420×340`；服务端 `stop` 后窗口销毁。该验证发现并修复了三个真实问题：`desktopCapturer` 在零缩略图请求时返回 `null` 图片导致枚举抛错；自定义协议必须注册在采集窗口的独立 session 而非默认 session；审批窗口的 `minWidth/minHeight` 与先锁定 `resizable` 会使共享窗口无法缩小。
- **未覆盖与后续。** B2 交付时尚未做桌面↔真实服务端↔手机查看器的完整 WebRTC/配对端到端验证，也没有用真实继承管道验证 Windows 下 fd 8/9 的 OS 行为（当前以子进程测试夹具与路由测试覆盖）；B3 已补齐移动端入口、媒体查看器、重连与设备/权限 UI 并完成模拟器端到端验证（见下），A2 真机验收仍待补；控制（C2）、真实窗口身份校验（C3）和弱网/长时资源验证（B4）不在 B2 范围。

### B3 实现记录 · 移动端只读查看器、入口、权限与标签（2026-12-18）

手机端已接入只读窗口预览：可从会话工具栏或项目筛选进入，经服务端转交桌面审批，批准后通过 WebRTC 显示真实窗口画面；拒绝、超时、宿主停止、窗口关闭、退后台/失焦和连接丢失都有状态文案、重新申请与返回入口。本轮不含控制（C2）与 A2 真机验收。

- **状态机与信令。** [viewer.ts](../../packages/client-runtime/src/windowPreview/viewer.ts) 负责权限/能力门控、会话阶段（`requesting`/`waiting_for_approval`/`connecting`/`viewing`/`paused`/`ended`/`failed`）、attempt/epoch/序号与宿主信令校验、首帧/末帧时间、失败分类和文案 key；[state/windowPreview.ts](../../packages/client-runtime/src/state/windowPreview.ts) 提供能力查询、会话订阅与 request/signal/stop 命令原子（signal/stop 按会话串行，stop 使用独立调度器，避免排队在卡住的 signal 后）。[viewer.test.ts](../../packages/client-runtime/src/windowPreview/viewer.test.ts) 共 17 个用例。
- **只读媒体与 WebView。** [WindowPreviewStreamWebView.tsx](../../apps/mobile/src/features/windowPreview/WindowPreviewStreamWebView.tsx) 用受限内联 HTML + CSP 在 WebView 中承载接收脚本：[window-preview-stream.browser.ts](../../apps/mobile/src/features/windowPreview/window-preview-stream.browser.ts) 建立 recvonly（VP8、上限 15 fps）PeerConnection，首帧用 `requestVideoFrameCallback`/`playing` 判定，按 epoch 丢弃迟到信令，静音/暂停时清屏，错误分类为 `unsupported`/`offer_failed`/`media_failed`/`connection_failed`；页面只接收 `{epoch}` 配置，脚本由 [generate-device-stream.mts](../../apps/mobile/scripts/generate-device-stream.mts) 打包为 gitignored `.generated/window-preview-stream`，Metro 通过 `@aicodev/mobile-window-preview-stream` 注入。没有输入或控制通道，播放面覆盖全屏但不提供手势缩放。文档/解析器/浏览器行为测试 29 个。
- **屏幕与入口。** [WindowPreviewRouteScreen.tsx](../../apps/mobile/src/features/windowPreview/WindowPreviewRouteScreen.tsx) 与 [useWindowPreviewViewer.ts](../../apps/mobile/src/features/windowPreview/useWindowPreviewViewer.ts) 组织检查、等待审批、连接、直播、暂停、结束和失败状态：顶栏显示项目、线程/环境/窗口来源、几何、只读标记与关闭，底部显示实时状态、来源、几何、Live since/Last frame、只读提示与 End preview；硬件返回、关闭、End、失焦/后台、路由 unmount 均发送停止并释放媒体，失败/结束卡片支持重新申请或返回；权限不足卡片复用共享权限标题/描述、`I've paired again` 刷新与权限提示。入口为会话顶栏按钮（[ThreadHeader.tsx](../../apps/mobile/src/features/threads/ThreadHeader.tsx)、[ThreadRouteScreen.tsx](../../apps/mobile/src/features/threads/ThreadRouteScreen.tsx)）、首页项目筛选菜单/标签（[HomeRouteScreen.tsx](../../apps/mobile/src/features/home/HomeRouteScreen.tsx)、[home-list-filter-menu.ts](../../apps/mobile/src/features/home/home-list-filter-menu.ts)、[ThreadListFilters.tsx](../../apps/mobile/src/features/home/ThreadListFilters.tsx)）及侧栏筛选菜单（[ThreadNavigationSidebar.tsx](../../apps/mobile/src/features/threads/ThreadNavigationSidebar.tsx)）；仅当服务端声明 `windowPreview` 能力时显示，草稿/缺失目标不显示。项目级入口只提交项目，审批窗不显示线程行。
- **设备标签与权限。** `windowPreview.request` 增加可选的查看者 `label`；服务端从当前配对会话取标签（缺失时回退通用标签）并转发给宿主，桌面审批窗显示 “Requested by <label>”；旧客户端省略 `label` 时保持原默认行为。共享 [authScopeOptions.ts](../../packages/shared/src/authScopeOptions.ts) 增加 `desktop-preview:view` 的标题与说明，供配对/权限列表与查看器权限卡片复用；权限不足时以共享文案呈现并可通过环境设置中的 Your permissions 核对（本轮实测显示 `View desktop windows: Allowed`）。
- **本轮端到端发现并修复的集成问题。**
  1. **入口可点击性。** 初版把入口放在会话底部浮动工作胶囊，Android 上被输入框命中区域遮挡、无法点击；改为会话顶栏按钮 + 项目筛选入口，并回退浮动胶囊改动。
  2. **Electron 安全协议被覆盖。** Electron 44 中后续 `registerSchemesAsPrivileged` 会覆盖此前 `--secure-schemes` 列表；桌面启动时 Clerk 注册 renderer scheme 后，`aicodev-window-preview` 不再是安全上下文，采集页 `navigator.mediaDevices` 为 `undefined`，导致选窗后 `getDisplayMedia` 一直失败。修复为在 Clerk 初始化后重新注册全部桌面协议（[DesktopClerk.ts](../../apps/desktop/src/app/DesktopClerk.ts)、[ElectronProtocol.ts](../../apps/desktop/src/electron/ElectronProtocol.ts)），并加单测；实测 `--secure-schemes` 包含 `aicodev-window-preview`。
  3. **mDNS 候选不可达。** 桌面宿主默认仅公布随机 `.local` mDNS 候选，Android WebView 经模拟器 NAT 无法解析，ICE 停在 `checking`，约 15 秒后宿主以 `host_stopped` 结束。修复为把 `WebRtcHideLocalIpsWithMdns` 合并进 `--disable-features`（[DesktopEarlyElectronStartup.ts](../../apps/desktop/src/app/DesktopEarlyElectronStartup.ts)、[DesktopPreReadyPlatform.ts](../../apps/desktop/src/app/DesktopPreReadyPlatform.ts)），保留用户/Linux 既有禁用项并加单测；实测宿主公布 `192.168.1.3` 与 IPv6 host 候选，ICE 连通并收到首帧。代价是 SDP 向已配对查看者暴露主机局域网/虚拟网卡地址，和 A2 实验的受信本机/局域网边界一致。
  4. **RPC 观测聚合。** 全量类型检查发现 `RpcInstrumentation` 的聚合表缺少新增的 `windowPreview.*` 方法；补 `window-preview` 聚合，[RpcInstrumentation.ts](../../apps/server/src/observability/RpcInstrumentation.ts)。
- **i18n。** 新增 75 条移动端英文源字符串与 2 条共享权限字符串；`gt generate` 生成 11 个语言目录后手工补齐中文翻译，其余语言按现有约定回退英文；`node scripts/i18n-check.ts` 通过。
- **测试与静态检查。** `viewer` 17、移动 WebView 29、桌面窗口预览/协议/启动修复 38、服务端窗口预览 12 个用例通过；移动端 React Compiler coverage 对 `windowPreview` 7 个用例通过；`vp run check` 覆盖全部改动路径、`knip:check` 与 `i18n:check` 通过。`check:changed` 在本机仍报告既有环境/平台相关失败（依赖补丁检查因 registry 缺少 `nitro-networking@0.6.1`、`DesktopClerk` 的三条 Windows 路径断言、`mobile-native-client`/`pair`/`ServerEnvironment` 的 Windows 路径或符号链接断言），均未在 B3 改动路径中引入新失败；需以 Linux CI 复核。
- **真实 Electron + 服务端 + Android 模拟器端到端（Windows / Electron 44.12.2 / Medium_Phone_API_37.0，2026-12-18）。** 用隔离 `--base-dir`/`--user-data-dir` 启动重建后的桌面与服务端，手机通过配对连接（标签 `Pixel E2E`），目标为含验证文本的记事本窗口：线程顶栏进入→桌面审批窗显示项目/线程/`Requested by Pixel E2E`→选记事本并允许→共享窗 `Sharing 记事本` 缩为 `420×340` 并置顶，手机显示记事本真实画面（可见输入文本），顶栏 `hello · 记事本 · 738 × 608`、底部 `738 × 608 · Live since 7:58:33 PM`、只读提示与 End preview，宿主采集轨 `1280×608`、预览 `738×608`、ICE `connected`。End preview 返回聊天并关闭共享；桌面 Stop sharing 触发手机 `Sharing ended` + Last frame + Apply again；Deny 触发 `Request denied`，Apply again 后批准成功；60 秒未批准显示 `Approval timed out`；按 Home 后共享窗关闭，回前台显示 `Preview stopped` + Start again；最小化记事本触发 `Window closed` 结束（当前未走 `window_hidden` 暂停分支，最小化/遮挡语义仍留 B4）。项目级入口在首页选择环境 `AICodev B3 E2E` 与项目 `hello-world-go` 后经筛选菜单 Window preview 打开，审批窗只显示 PROJECT 与 REQUESTED BY，批准后可观看，End 返回首页。权限验证：无 `desktop-preview:view` 的 `TK-WinPC` 连接打开预览显示 `Window preview needs permission` 卡片（共享标题/描述、I've paired again、Back to chat、Your permissions 提示）；`AICodev B3 E2E` 的 Your permissions 列出 `View desktop windows: Allowed`。审批超时/拒绝/停止后的 Apply again 均能重新发起并成功。
- **未覆盖与后续。** A2 真机同局域网/弱网/TURN/防火墙、iOS 与平板横屏、多查看者/`busy` 竞争、查看中途网络切换与恢复、30 分钟上限与长时资源曲线、`window_hidden` 与暂停恢复的真实行为、控制（C2）、窗口身份（C3）、桌面主动发起共享与远程取消审批仍未验收；项目筛选处于“所有环境”且多个环境存在同名且均启用预览的项目时，入口会取首个匹配项目（本次因此进入 `TK-WinPC` 的权限提示），先选环境可消除歧义，后续可让入口明确显示目标环境或要求先选环境。

### 增量实现记录 · 自动预览目标与记住窗口授权（2026-12-18）

本轮在 B1–B3 只读预览之上改变默认入口：用户不再每次从全部窗口中挑目标，也不再每次重新批准同一窗口。B1–B3 记录中的“本地选择器手动选窗/每次重新允许”是当时行为，已由本节取代；以下记录与旧版手动路径兼容。

- **自动目标解析。** 服务端 [WindowPreviewTargets](../../apps/server/src/windowPreview/WindowPreviewTargets.ts) 在 `windowPreview.request` 中附带可选 `project.workspaceRoot`、`project.previewUrls`（最多 8 个 http/https 地址）与 `thread.worktreePath`。`previewUrls` 来自项目 `aicodev.json` 和已存项目脚本的 `previewUrl`，以及该线程拥有的、被 AICodev 观测到的活动开发服务器（`PortScanner.PortDiscovery`，过滤 owner thread）；没有 `PortDiscovery` 或旧服务端时该来源为空。桌面 [WindowPreviewHost](../../apps/desktop/src/windowPreview/WindowPreviewHost.ts) 收到带提示的请求后按固定顺序选目标：先找**当前正在运行且可执行文件位于项目根/工作树内的产物窗口**（[WindowPreviewTargeting.ts](../../apps/desktop/src/windowPreview/WindowPreviewTargeting.ts)，排除 `node_modules`、`.git`、`.task`、`.venv` 等目录，Windows 经 HWND→PID→进程映像路径映射）；没有产物窗口时再尝试 `previewUrls`：优先复用已记住且仍存在的浏览器窗口，否则用 `shell.openExternal` 交给电脑默认浏览器并轮询最多 12 秒识别新出现/切到前台/标题变化的浏览器窗口（[WindowPreviewHostElectron.ts](../../apps/desktop/src/windowPreview/WindowPreviewHostElectron.ts)）。两者都没有（或浏览器打开失败）时直接以 `no_preview_surface` 结束，不开审批窗。
- **记住首次授权。** 首次允许只在真实采集就绪（`captureReady`）后写入 [WindowPreviewGrants.ts](../../apps/desktop/src/windowPreview/WindowPreviewGrants.ts) 的 `stateDir/window-preview-grants.json`（`version: 1`，最多 64 条，串行读改写；坏文件按空记录处理）。记录 `projectId + sourceId + processPath` 及窗口标题/类型/可选 `previewUrl`/时间；当时匹配先看 `projectId + sourceId + processPath`，无进程路径时回退标题（该标题回退已由 2026-12-19 的 C3 进度记录取消，并新增进程启动时间核对）。再次请求同一仍存活的窗口时，宿主把预选 token 与 `autoApprove: true` 交给审批页，页面无需本地点击即调用 `getDisplayMedia`；已记住的 Web 授权复用原浏览器窗口而不新开标签。旧的、无提示字段的请求仍走原来的手动选择器；首次仍必须在本机审批页点 Allow。
- **撤销与界面。** 共享窗口底部新增 `Forget window`，调用新增的 `forget` IPC：删除该项目/窗口的记住记录、结束会话并关闭共享。审批页仍显示候选列表，但自动选中的候选已预选、滚动到可见并取得焦点；`autoApprove` 时 `getDisplayMedia` 不再要求用户手势（仅限宿主标记为自动批准的本次会话）。移动端为结束原因 `no_preview_surface` 增加 `No preview available` 卡片（说明没有运行中的应用窗口或网页预览，提供 Try again/Back to chat；中文为“没有可用的预览”）；桌面 `Forget window` 及移动端新增文案已补 11 个语言文件（中文已翻译，其他语言沿用英文 seed）。
- **测试与静态检查。** 桌面 `windowPreview` 4 个文件 41 个用例（含新增 [WindowPreviewGrants.test.ts](../../apps/desktop/src/windowPreview/WindowPreviewGrants.test.ts)、[WindowPreviewTargeting.test.ts](../../apps/desktop/src/windowPreview/WindowPreviewTargeting.test.ts) 及宿主/页面用例）、服务端 2 个文件 12 个用例、`client-runtime` viewer 17 个与移动端窗口预览 29 个用例，共 9 个文件 **99 个用例通过**；`node scripts/i18n-check.ts` 与 `vp run check`（全部改动源文件）通过。
- **真实端到端（Windows / Electron 44.12.2 / Medium_Phone_API_37.0，2026-12-18）。** 在开发实例上以 `hello-world-go` 已运行的 Wails 产物窗口（`Desktop Template`）验证：手机从 Hello 会话点 Open window preview，审批页在 TrafficMonitor、Android 模拟器、DevTools 等窗口中自动预选并聚焦 `Desktop Template`，未手动点选直接 Allow 后进入 Live（`Hello · Desktop Template · 908 × 606`，`Live since 10:36:39 PM`）；结束预览后再次打开，无审批窗直接进入 Live（`Live since 10:38:05 PM`）。共享窗 `Forget window` 清空记录后手机回到 Sharing ended，再次打开重新出现审批页，允许后记录恢复；最终保留 `Desktop Template` 一条 `kind: binary` 记录。另用临时项目 `b4-web-fixture`（`aicodev.json` 的 `previewUrl=http://127.0.0.1:9417/`）从项目筛选菜单验证 Web 路径：首次请求打开默认浏览器 Chrome，审批页预选 `B4 Web Preview Fixture - Google Chrome`，允许后手机实际显示该页面（`1216 × 536`，`Live since 11:12:31 PM`），记录 `kind: web` 与 `previewUrl`；结束再开无审批窗直接 Live（`11:13:40 PM`），未再新开标签。再用无产物、无预览地址的临时空项目验证：点 Window preview 后无审批窗，手机显示 `No preview available` 及说明、Try again、Back to chat。测试项目、夹具服务器、相关 grant 和 Chrome 夹具标签均已移除，手机恢复到 Hello 会话。另以真实 Electron 进程直接驱动 `openWebPreviewWindow` 探针：13 个窗口均解析到进程路径，返回 `window:263866:0`（`B4 Web Preview Probe - Google Chrome`，`chrome.exe`），确认默认浏览器窗口检测不依赖测试替身。
- **边界与未覆盖。** 自动识别的是**已经运行的**项目内可执行产物窗口，不会自动启动应用，也不监视之后才出现的窗口；没有产物且没有预览地址时才提示无预览界面。未归属 AICodev 的外部开发服务器只有在项目 `aicodev.json`/脚本配置了 `previewUrl` 时才会被当作 Web 预览目标（例如本项目外部启动的 Vite 9250 不自动发现；Hello 项目走二进制窗口路径）。当时记住的是窗口级授权，`sourceId` 为窗口句柄；C3 进度记录（2026-12-19）已加入进程启动时间核对和多实例歧义处理，但受管任务重建、跨重启恢复等仍待补。进程/窗口映射目前仅实现并实测 Windows，非 Windows 平台的自动识别未验收；线程拥有的活动服务器发现、`no_preview_surface` 中文文案与旧服务端/旧客户端兼容由测试覆盖，未单独做真机组合验收。弱网/长时资源与 `window_hidden` 仍留原计划的后续阶段（其中 `window_hidden` 宿主判定已由 B4 进度记录补齐）。

### B4 进度记录 · 目标窗口最小化/隐藏暂停、连续开关与空闲基线（2026-12-19）

B2/B3 的采集页已有基于静音轨的 `window_hidden` 上报与移动端暂停/清屏 UI，但宿主每 2 秒的存活检查在 Windows 最小化时先把目标当成关闭（B3 记录中最小化记事本触发 `window_closed`）。本轮补齐宿主侧判定，使最小化/隐藏与真正关闭分离。

- **改动。** [WindowsForeground.ts](../../apps/desktop/src/electron/WindowsForeground.ts) 增加 `IsWindow`、`IsWindowVisible`、`IsIconic` 的只读绑定；[WindowPreviewHostElectron.ts](../../apps/desktop/src/windowPreview/WindowPreviewHostElectron.ts) 通过新的端口方法 `windowVisibility` 返回 `visible`/`hidden`/`gone`/`unknown`。宿主 [WindowPreviewHost.ts](../../apps/desktop/src/windowPreview/WindowPreviewHost.ts) 的存活循环把枚举结果与原生可见性合并（纯函数 [resolveCaptureVisibility](../../apps/desktop/src/windowPreview/WindowPreviewTargeting.ts)）：窗口最小化或隐藏（含关闭到托盘）→ 只发一次 `state: paused, reason: window_hidden`，保留会话、审批与共享窗，不清除 `Live since`；恢复 → 发 `state: viewing`，同一 PeerConnection 继续，无需重新审批或打开新会话；`IsWindow` 为假（真正销毁/退出）→ 仍以 `ended window_closed` 清理。窗口仍存在但临时从采集枚举消失时也按暂停处理，而不是结束；没有原生可见性能力的适配器保持原有消失即关闭行为。线上契约无需改动，移动端已有的 `Window hidden` 卡片（清屏、Last frame、提示恢复）直接生效。
- **测试与静态检查。** 新增宿主用例覆盖最小化→暂停、恢复→继续、可见但短暂移出枚举→暂停/恢复、销毁→`window_closed`，以及 `resolveCaptureVisibility` 的组合断言；桌面 `windowPreview` 4 个文件与 `WindowsForeground` 测试共 5 个文件 44 个用例、整个窗口预览回归套件 10 个文件 **102 个用例通过**；改动文件 `vp run check` 通过。
- **真实 Electron + 服务端 + Android 模拟器验证（2026-12-19，Windows / Electron 44.12.2）。** 对 `Desktop Template` 进入 Live（`Live since 2:15:30 AM`）后最小化：手机在约 2 秒内切到 `Window hidden`，显示“The shared window is hidden or minimized. Restore it on your computer to resume.”与 `Last frame 2:15:47 AM`，未出现审批窗或 `Window closed`，桌面 `Sharing Desktop Template` 保持；恢复窗口后手机在约 2 秒内回到 Live，`Live since` 仍为 `2:15:30 AM`，无需操作。为验证恢复后画面确实继续更新，另用临时 `aicodev.json` 项目（`previewUrl=http://127.0.0.1:9417/`，页面含实时时钟）走 Web 目标：首次批准 Chrome 后 `Live since 2:21:03 AM`；最小化 Chrome 后手机显示 `Window hidden`、清屏、`Last frame 2:21:23 AM`，共享窗 `Sharing Google Chrome` 保留；恢复后自动回到 Live，手机画面重新出现且时钟走到 `02:21:49`；随后 End preview，并从服务端移除临时项目、删除夹具目录与 Chrome 标签，保留 `Desktop Template` 的记住授权，手机回到 Hello 会话。说明：测试开头 `Desktop Template` 已处于不可见状态（非最小化），经 `ShowWindow` 强制显示后其 Wails WebView2 自身为空白，因此用带实时时钟的 Web 目标核对恢复帧；该空白属于测试应用状态，不是预览暂停逻辑所致。
- **连续开关 30 次与资源采样首轮（2026-12-19，模拟器 + 实际 Electron/服务端/Wails；Windows / Electron 44.12.2 / Medium_Phone_API_37.0）。** 对 `Desktop Template`（Wails 1080×632，远端 916×536）以已记住授权进入 Live、再 `End preview` 返回 Hello 线程的方式自动循环 **30 次**（两段 12+18 次；手机端真实 UI 操作，桌面无人工审批）。**30/30 次完成 Live→退出→返回线程**，每次采样后仅剩 `Desktop Template` 主窗（`Sharing` 与审批窗计数均为 0）。计时：28 次正常打开到 Live 为 5.94–8.62 s（中位 6.10 s、均值 6.46 s）；另有 2 次自动化点击未触发预览，脚本等待并重试后才进入 Live（243.01 s / 243.66 s，含重试等待，不是打开耗时）；第一段有一次点击未触发、重新起一段后续跑（未计入 Live 计时）。`End preview` 到线程可点击 30 次样本为 3.38–3.92 s（中位 3.465 s、均值 3.53 s）。过程未见错误卡/待审批卡，但也暴露了自动化快速点击偶发漏击（未定位到产品原因，真机手动需复核）。**内存（一次开发实例样本，非发布版/真机结论）**：桌面 Electron 进程组合计 1625.6–1666.9 MB，主进程 205.2–239.4 MB，服务端进程 245.8–261.6 MB，Wails 目标 38.0–38.1 MB，无持续上升；**移动端 PSS 从循环前 1,387,502 KB 升到 30 次后 1,527,789 KB（+137 MB，+10.1%）**，随后 5 分钟空闲回落到约 1,503 MB（仍比循环前高约 126 MB）。30 次的 `UiAutomator` 采样均在退出后确认无残留共享/审批窗；但没有采集采集轨/编码器/PeerConnection 句柄数，且移动端为 dev 客户端（无强制 GC/原生 WebView 句柄归因），**不能据此宣称无泄漏或资源有界，移动端 PSS 上升列为待归因项**。
- **5 分钟空闲基线（2026-12-19，同上环境；预览已退出）。** 21 个样本、约 15 s 间隔，持续 301.7 s：始终 `Sharing=0`、`approval=0`、仅 `Desktop Template` 1 个目标窗；移动端 PSS 1,506,837→1,503,429 KB（均值 1,502,714 KB，基本平稳）；Electron 主进程均值 215.4 MB（214.7–215.9），服务端进程均值 266.5 MB（264.0–269.6），Wails 39.9 MB 恒定，Electron 合计均值 1725.3 MB。按 15 s 进程 CPU 时间差分：服务端均值约 0.61%（最大 2.19%）、主进程均值约 0.04%（最大 0.21%）、Wails 0%（20 个间隔全为 0）。这不是关闭功能前后的 A/B：同一 dev 实例的服务端仍有后台开发活动，也未测 GPU/网络流量；只作为本机空闲占位基线，发布版/真机基线与长时间曲线仍待补。
- **长时预览样例与 30 分钟会话尝试（2026-12-19；约 13 分钟后被外部介入打断，未完成上限验收）。** 07:44:53 以记住授权打开只读预览，`Live since 7:44:58`（916×536），每 30 s 采样一次。前 24 个有效直播样本（30–720 s，即到 07:57:06）内 `Live since` 文本恒定、`Sharing=1`/审批窗=0：移动端 PSS 1,505,693→1,569,558 KB（+64 MB / +6.2%，均值 1,521,824 KB；其中约 2.5–9 分钟在 1,509 MB 附近，600 s 样本出现一次约 +57 MB 阶跃后回落至 1.57 GB 附近）；Electron 合计 1,951.6–2,010.7 MB（均值 1,985.2 MB），主进程 260.8–265.9 MB（均值 262.3 MB），服务端进程 266.9–271.2 MB（均值 268.9 MB），Wails 39.6–40.0 MB（与空闲一致）；按 30 s 进程 CPU 差分，主进程均值 7.22%（5.78–8.85%）、服务端均值 0.59%（0.26–1.41%）、Wails 约 0%（一次 0.05%）。相对上一轮空闲均值，直播中 Electron 合计约 +260 MB、主进程约 +47 MB、服务端约 +2.4 MB，Wails 不变；桌面内存走势平稳，移动端仍有阶梯式上升，归因项保持开放。**阶段中断**：桌面/服务端 trace 在 07:57:12、07:57:34、07:58:08 出现 `handleRequestControl`/`promptForControl`（07:57:37 出现控制租约），随后手机在 07:57:36/07:58:06 显示 `Control ended. The control lease ended…`；07:58:32 目标 Wails 窗口被最小化（`IsIconic=true`），宿主在 07:58:36 报告 `Window hidden`、`Live since` 消失而 Sharing 窗保留（暂停语义符合既有 B4 行为），脚本随后点 `Back to chat` 结束并关闭共享窗（最终 `Sharing=0`、审批=0、回到 Hello 线程，之后把 Wails 窗口恢复）。**采样脚本未点击 Request control/Allow**，也未触发目标最小化；这些外部输入来源未定位，因此本轮只作为约 12 分钟连续直播样例与一次真实的隐藏转场观察，不用于通过 30 分钟上限；`Session timed out` / `view_timeout` 的 30 分钟终态仍未在真实会话中验证。应将本机其他操作隔离后复测完整 30 分钟会话。
- **完整 30 分钟长时会话与超时终态（2026-12-19，隔离复测通过）。** 在开启 Windows 防睡眠（`SetThreadExecutionState`）与模拟器 stay-awake、不进行其他本机输入的条件下，08:05:58 以记住授权打开只读预览，`Live since 8:06:03`（1036×606）。30 s 采样共 59 个直播样本（30.23–1770.25 s）：`Live since` 文本始终不变，状态始终为只读 + `Sharing=1` / 审批=0 / 目标相关窗=2，无控制/错误/重连提示。到 `1800.25 s` 的样本（08:36:11，距 Live since 约 30 分 08 秒）时 Live 结束：手机显示 **Session timed out**、`Window preview sessions last up to 30 minutes. Apply again to continue viewing.`、`Apply again`、`Back to chat`、`Read-only`，同时 `Sharing=0`、审批=0、只剩目标主窗；说明 30 分钟上限按预期触发并回收共享窗。桌面内存随之从 1421.2 MB（Electron 合计）/239.7 MB（主进程）/211.1 MB（服务端）降到 1191.6/187.0/210.6 MB（Wails 36.9 MB 不变）；移动端 PSS 1,529,085→1,538,781 KB。随后点 `Back to chat`（08:36:27）回到 Hello 线程与 `Open window preview`，最终 `Sharing=0`、审批=0，Wails 目标窗仍在。
- **30 分钟期间的资源与稳定性。** 上述 59 个直播样本：移动端 PSS 1,552,964→1,529,085 KB（净 -23.9 MB；最小 1,520,201、最大 1,569,063、均值 1,537,388 KB），数十分钟内在约 1.52–1.57 GB 间波动，无持续上升（相对 30 次开关后 1,527,789 KB 基本持平）；Electron 合计首次 1882.9 MB、峰值 1909.6 MB，约 5–6 分钟后回落到 1400.5–1452 MB 区间，均值 1498.7 MB；主进程 228.0–253.3 MB（均值 235.2），服务端 209.8–268.3 MB（均值 220.0），Wails 36.9–37.4 MB 基本恒定。30 s 进程 CPU 差分：主进程均值 6.75%（5.94–7.86%）、服务端均值 0.57%（0–1.61%）、Wails 均值 0.01%（0–0.1%）。未采 GPU/网络/编码轨计数，也不含发布版/真机；`30 次循环 PSS +137 MB` 的残留与本次稳定趋势共同说明需发布版/GC/原生 WebView 句柄归因，不能把循环后上升直接定性为泄漏。
- **查看中途媒体路径中断与恢复（2026-12-19，B4 回退演练）。** Live（`Live since 8:50:05`，916×536）期间先移除 `adb reverse tcp:13773`：已建立的会话 20 s 内仍保持 Live、共享窗未关（只能证明既有隧道不随之断开，不能当作断网测试）。改为在 08:51:21 打开模拟器飞行模式，切断 WebRTC 媒体路径而信令仍经 adb reverse 存活：+4.4 s 时仍 Live，+8.7 s 时手机变为媒体失败卡 `The desktop video stream could not be played. Try again.` + `Try again` / `Back to chat`（未自动重试）；桌面在 08:51:27 `finishSession`，共享窗关闭，只剩 Wails 目标窗；服务端 trace 同时显示 08:51:27 的 `windowPreview.stop`（客户端在媒体失败后停止旧会话），距切断约 6 s。08:52:13 关闭飞行模式后，失败卡不会自行消失；点 `Try again` 后先短暂 `Waiting for approval`（记住授权自动批准，无本机对话框），约 9.4 s 后恢复 `Live since 8:53:19`，共享窗重新出现。随后 `End preview` 回到 Hello 线程，最终 `Sharing=0`、审批=0，飞行模式已关，Wails/主仓干净。本轮只验证“媒体路径中断、信令存活”的恢复；**完全断网/信令中断、网络切换、弱网/丢包与真机同局域网/蜂窝**仍待补。
- **锁屏与休眠暂停（2026-12-19）。** Electron 在锁屏或挂起时拒绝待审批请求，暂停共享并撤销控制。最小化也会禁用视频轨，恢复时复核目标，控制需要重新批准。独立 Electron 夹具注入锁屏、挂起、唤醒、解锁事件，实测锁定期间唤醒仍保持视频轨禁用，解锁后恢复，关闭后监听器数回到基线。禁用轨可能继续传输黑帧。Android 模拟器实测 Wails 最小化后隐藏画面，恢复后只读。
- **B4 仍待完成。** 真机同局域网/蜂窝、弱网/丢包、TURN/防火墙、查看中途完全断网/网络切换（本轮只验证飞行模式切断媒体路径，信令经 adb reverse 保持）；其余遮挡场景（多显示器、非置顶窗口/前台竞争等）与 DPI 缩放；真实 Windows 锁屏、休眠与恢复及网络流量回归；发布版/真机资源基线、关闭功能 A/B、移动端 PSS 残留的 GC/原生句柄归因、GPU/网络/编码轨观测；跨项目/多设备与其余回退演练。C1 已完成首轮 Wails 实验（见下节）；C2 首版最小闭环已通过模拟器端到端验收（见下节 C2 进度记录），共享窗遮挡点的滚轮回退与本地缩放/平移已补，其余扩展边界仍待补；C3 已完成窗口身份、多实例歧义及受管任务重建首版（含自动重试恢复，见下节），完整边界仍待补；本节完成 B4 中的目标窗口最小化/隐藏生命周期、30 次连续开关、5 分钟空闲首轮、12 分钟被打断样例、完整 30 分钟长时会话/超时终态与媒体路径中断恢复（均模拟器 + dev 实例，非真机/发布版）。

### C3 进度记录 · 窗口进程身份、多实例歧义与受管任务重建首版（2026-12-19，含自动重试恢复）

B2/B3/增量记录中的记住授权只使用 `projectId + sourceId + processPath`，同一可执行文件重启后若窗口句柄被复用，可能把新进程的窗口误认为已批准实例；自动目标在项目存在多个产物窗口时取第一个，也不符合“同名应用或多个实例不得按标题自动挑选”的规则。本轮补齐 C3 的窗口强身份与多实例歧义两项，受管任务识别与重建提示仍待后续。

- **强身份。** [WindowsForeground.ts](../../apps/desktop/src/electron/WindowsForeground.ts) 通过 `GetProcessTimes` 读取进程创建时间（与 PowerShell `StartTime` 对齐到毫秒）；[WindowPreviewHostElectron.ts](../../apps/desktop/src/windowPreview/WindowPreviewHostElectron.ts) 把 `processStartTimeMs` 随窗口来源与候选项传递，[WindowPreviewHost.ts](../../apps/desktop/src/windowPreview/WindowPreviewHost.ts) 在首次采集就绪后把它写入记住授权。`matchesRememberedGrant` 现在要求同一 `projectId + sourceId + processPath + processStartTimeMs`，取消无进程路径时的标题回退；旧版本缺少 `processStartTimeMs` 的授权不再自动连接，下次需本机 Allow 后写入新授权。窗口仍以 `sourceId`（HWND）+ 可执行路径 + 进程启动时间关联；进程父子关系与 Go 重编译后的替换恢复已由下方“受管任务重建首版”补上。
- **多实例歧义。** `findBinaryArtifactWindows` 返回全部项目产物窗口；宿主在零个时走 Web 预览，恰好一个时自动选它（首次仍需本机 Allow），多个时默认不猜测并回到本地审批选择器（无预选、无自动批准）。例外：若其中一个窗口与已记住授权强身份完全匹配，则同一窗口可直接重连；即使句柄/可执行路径相同但进程启动时间不同，也不会自动重连。项目级入口与无提示字段的旧服务端路径仍保留手动选择；Web 目标在同一浏览器窗口以强身份匹配后复用。
- **测试与静态检查。** 新增宿主用例覆盖多产物窗口打开选择器（无 `selectedToken`/`autoApprove`）、记住其中一个实例后直接重连、以及同句柄同路径但进程启动时间不同时回到选择器；`WindowPreviewTargeting.test` 更新多产物窗口、强身份匹配、进程重启与标题回退断言；`WindowPreviewGrants.test` 校验新字段拒绝非法值。桌面 `windowPreview` 4 个文件与 `WindowsForeground` 测试共 5 个文件 45 个用例、整个窗口预览回归套件 10 个文件 **103 个用例通过**；改动文件 `vp run check` 通过。
- **真实 Electron + 服务端 + Android 模拟器验证（2026-12-19，Windows / Electron 44.12.2）。** 重建后的 Dev/服务端加载新宿主后，对仍存活的 `Desktop Template`（PID 10608，FFI `GetProcessTimes` 与 PowerShell `StartTime` 都得到 `1797560547069` ms）验证：旧授权（缺 `processStartTimeMs`）不再自动进入，手机点 Open window preview 弹出审批窗，手机为等待审批；点 Deny 后手机显示 `Request denied`。随后仅把该真实进程创建时间补入同一授权，再点 Apply again：不再出现审批窗，直接 `Live`（`Hello · Desktop Template · 916 × 536`，`Live since 2:36:34 AM`），说明真实 FFI 字段与记住匹配一致；End preview 后手机回到 Hello 会话。当前保留的 `Desktop Template` 授权已带 `processStartTimeMs`。多实例歧义的选择器/重连行为由宿主测试覆盖，未额外启动第二个 Wails 实例做真机验证。
- **受管任务重建首版（2026-12-19，追加）。** 新增纯逻辑 [WindowPreviewReplacement.ts](../../apps/desktop/src/windowPreview/WindowPreviewReplacement.ts)：规范化可执行路径（大小写/斜杠/`\\?\` 前缀）、用祖先进程的 `processId + processStartTimeMs` 建立不可复用的身份，并要求旧/新窗口进程在前 4 层祖先内共享同一启动器（同一 agent/终端根不算，仅同 PID 不同启动时间也不算）。[WindowPreviewHostPort.ts](../../apps/desktop/src/windowPreview/WindowPreviewHostPort.ts) 增加可选 `processAncestry`；[WindowPreviewHostElectron.ts](../../apps/desktop/src/windowPreview/WindowPreviewHostElectron.ts) 在 Windows 用 `Get-CimInstance Win32_Process` 的父进程表配合既有 FFI 创建时间/路径实现读取。[WindowPreviewHost.ts](../../apps/desktop/src/windowPreview/WindowPreviewHost.ts) 对自动选中的项目产物（`binary`）在采集就绪时记录进程血缘；窗口消失/采集轨结束且存在可验证祖先时，以 `ended(recompiling)` 结束并保留 2 分钟替换提示（原轨道与控制租约照常立即清理）。同项目/线程的下一次请求中：唯一验证匹配的相同路径新窗口 → 自动选取并按既有授权只读恢复（不弹本机批准窗；控制仍需重新 `Request control` 并本机 Allow）；新窗口尚未出现 → 再次 `ended(recompiling)` 并保留提示，用户可稍后 `Apply again`；启动器不匹配、路径不同、候选歧义或提示过期 → 不自动批准，回到普通本机确认/选择器；其他正常结束都会清除提示。不改变服务端/线协议，复用既有 `recompiling` 原因与移动端 `App restarting` + `Apply again` 文案。
- **测试与静态检查（受管任务首版）。** 新增 `WindowPreviewReplacement.test.ts` 8 个纯用例（路径规范化、同启动器匹配、异路径/同进程/PID 复用、近层祖先边界、歧义分类、父进程表解析与环/上限）；`WindowPreviewHost.test.ts` 新增 4 个用例（`recompiling` 结束→等待中重试不弹窗→验证替换自动只读恢复；不相关启动器不自动批准；两个匹配候选回本地选择；提示 2 分钟过期）。桌面窗口预览与 `WindowsForeground` 套件 **6 个文件 / 62 个用例通过**；改动的 6 个源/测试文件 `vp run check` 通过。
- **真实 Wails Go 重编译 E2E（2026-12-19）。** 新宿主加载后对 `Desktop Template`（旧 PID 30784 / HWND 2821312，1080×632）进入 Live 并申请控制、本机 Allow 成功（`Controlling`）。修改 `hello-world-go/main.go` 触发 `wails3 task dev` 重编译：Wails 变为 PID 3256 / HWND 13110564（1080×700），约 3.6 秒后手机显示 `App restarting`、旧帧 `Last frame 6:16:58`、`Apply again`/`Back to chat` 与 Read-only，共享窗关闭，原控制不再存在。点 `Apply again`：旧链 `30784 > 30316 > 8992 > 13144 > 17104…` 与新链 `3256 > 19864 > 9956 > 13144 > 17104…` 在第 3/4 层共享 `wails3.exe` 启动器（13144/17104），宿主自动选取并只读恢复，**没有出现本机批准窗或选择器**，手机直接 Live（`826 × 536`）并重新出现共享窗。随后点 `Request control` 重新出现本机 `Allow remote control?` 对话框；Allow 后 `Controlling`、`Release control` 回到 Read-only 且无控制结束提示、`End preview` 返回 Hello 线程。探针改动 `main.go` 已还原，`hello-world-go` 与主仓干净。
- **自动重试恢复（2026-12-19，追加）。** 移动端在 `ended(recompiling)` 且非本地请求、权限/能力 gate ready、页面 focused 且 App foreground 时，每 2 秒自动发起一次新请求（[useWindowPreviewViewer.ts](../../apps/mobile/src/features/windowPreview/useWindowPreviewViewer.ts)）；在途期间 [viewer.ts](../../packages/client-runtime/src/windowPreview/viewer.ts) 的 `request/start` 保留旧帧元数据与 `recompiling` 结束快照，[WindowPreviewRouteScreen.tsx](../../apps/mobile/src/features/windowPreview/WindowPreviewRouteScreen.tsx) 继续显示 `App restarting` 卡而非闪回通用 loading；一旦宿主收到新窗口（Round 7 的验证替换逻辑）即自动只读恢复，提示过期变为 `no_preview_surface` 或用户退出/切后台即停止。无需用户点 `Apply again`；`Apply again`/`Back to chat` 仍可手动使用，自动重试不绕过控制重新审批。新增 1 个 viewer reducer 用例（recompiling 后 `request/start` 保留帧元数据且仅该原因保留；`window_closed` 不保留）；client-runtime/mobile 窗口预览套件 **4 个文件 / 57 个用例通过**，改动文件 `vp run check` 通过。
- **真实自动重试 E2E（2026-12-19，Wails Go 重编译第二轮）。** 加载新移动 bundle 后对当前 `Desktop Template`（PID 23516 / HWND 330980，1080×700）经本地批准窗口选择并 Allow 进入 Live（`826 × 536`），随后申请控制并 Allow 成功（`Controlling`）。再次修改 `main.go` 触发 `wails3 task dev` 重编译：旧采集结束（桌面 trace 06:29:32 `replacementHintFor`/`finishSession`），**未再人工点 `Apply again`**；移动端 2 秒后自动发起新请求（服务器 trace 06:29:34 `windowPreview.request`，桌面 06:29:35 `buildCandidates`/`validReplacementHintFor`），新 Wails PID 16592 / HWND 21367984 被验证替换并在 06:29:36 自动只读恢复（`Live since 6:29:36`，`826 × 536`；新 Sharing 窗）。首次轮询（约 4.9 秒）时 Live 已完成，旧控制已清除、未复用；随后 `Request control` 重新出现本机 `Allow remote control?` 对话框，Allow → Controlling，Release → Read-only 无提示，End preview → Hello 线程。`main.go` 已还原，`hello-world-go` 与主仓干净。
- **重编译恢复的瞬时失败续试与预算（2026-12-19，追加）。** 此前自动重试只处理 `ended(recompiling)`；若重试请求遇到连接失败/未知结果，state 落入 `failed` 后自动轮询停止、UI 变为失败卡，需要手动重试。现在 [viewer.ts](../../packages/client-runtime/src/windowPreview/viewer.ts) 导出 `WINDOW_PREVIEW_RECOMPILING_RECOVERY_WINDOW_MS=120000` 与 `isWindowPreviewTransientRecoveryFailure`：仅 `connection`（unavailable/dropped）和 `request internal_error` 视为可自动续试；权限、`request busy`/其他确定性错误、`signal` 等不自动重试。[useWindowPreviewViewer.ts](../../apps/mobile/src/features/windowPreview/useWindowPreviewViewer.ts) 以 ref 记录一个 120 秒恢复预算并由 `recompilingRecovery` 驱动 UI：从 `ended`/`requesting`(recompiling) 开始，跨瞬时 `failed` 保留 episode 并每 2 秒续试；在权限/foreground/focused 前提下，成功进入 waiting/connecting/viewing/paused、非 recompiling 结束、locallyRequested、切后台/失焦或预算耗尽时清除；[WindowPreviewRouteScreen.tsx](../../apps/mobile/src/features/windowPreview/WindowPreviewRouteScreen.tsx) 在 episode 内（含 failed/requesting）持续显示 `App restarting` 卡，不再闪错误卡；预算耗尽后回落到错误卡可手动 Try again。新增 1 个 viewer 分类单测（2 种 connection 与 `request internal_error` 为 true；`request busy`、`signal internal_error`、permission、null 为 false）；client+mobile 窗口预览 **6 文件 / 74 用例通过**（此前 6/73），改动文件 `vp run check` 通过。真实成功路径回归 E2E：Live 9:40:01 时向 main.go 追加临时注释触发 `wails3 task dev` 重编译；+8.8 s 手机显示 `App restarting` / “The app is recompiling or restarting. The preview resumes when it is ready.” / `Apply again` / `Back to chat`；+11.7 s `Waiting for approval`（记住授权自动批准）；+15.1 s 恢复 `Live since 9:43:04`（`826 × 536`，新 Wails PID 15348/新 HWND）；未点 `Apply again`。随后 End preview 并还原 main.go。**真实失败注入见下条**；此前瞬时失败/预算耗尽的自动续试、错误卡回落由分类单测与代码路径覆盖；确定性失败的手动重试沿用既有卡片。
- **真实信令中断注入与重试连续性（2026-12-19，追加；部分通过）。** 为验证 120 秒续试，在 `App restarting` 出现后立即用 `adb kill-server` 保持约 7 秒，切断移动端到宿主/服务的 WS（随后 `adb start-server` 并恢复 13773/8085/8081/8082/9471 五个 reverse 端口），不点击任何重试按钮。第四次（修复后）运行：10:06:08 旧会话因重编译结束并留下替换提示；10:06:10 自动重试 #1（request/subscribe）；10:06:11 断网，服务端 `disconnectViewer` 结束该会话；10:06:22 重连 subscribe；**10:06:28 移动端自动发出重试 #2**，服务端 `windowPreview.request`、桌面 10:06:29 `buildCandidates`/`validReplacementHintFor`。手机侧：+8.83 s 显示 `App restarting` 后断网 7 s；+18.86 s 旧请求进入 `Waiting for approval`；+25.61 s 因 `viewer_disconnected` 重新显示 `App restarting`（未手动操作）；+28.44 s 再次 `Waiting for approval`；因未点击本机批准窗，+87.76 s 出现 “No one approved the request on your computer in time. Apply again to ask again.” 超时卡（服务端 10:07:28 `endSession`）。修复前运行能复现“重连后直接停在 Apply again 结束卡且不再自动请求”；为让续试跨重连存活，本修复把 `ended(viewer_disconnected)` 在已有预算内视作可续试中断，并在 `requesting`/`waiting_for_approval`/`connecting` 与短暂 gate checking/failed 时保留预算，只有 viewing/paused、确定性结束、本地退出/切后台或预算过期才清除；episode 内 `ended(viewer_disconnected)` 也继续显示 `App restarting`。**当时结果与限制**：自动续试已跨真实信令中断存活并重新发请求；因替换提示在断网前的自动重试已被消费，重连后的请求需要本机重新批准，本次未人工批准所以没有自动回 Live（仅到自动重发请求并等待本机批准）；及时本机批准后的自动回 Live 已由下条补验。仍未验：确定性失败的错误卡回落（预算耗尽与未断 WS 的纯 request `internal_error` 注入已分别由 Round 23/24 E2E 验证，见下条）。
- **真实信令中断后本机重新批准并自动回 Live（2026-12-19，追加；补齐上条限制）。** 在 `Live 10:48:42`（`826 × 536`，Wails PID 37776/HWND 3803116）时向 main.go 追加临时注释触发重编译；脚本监测桌面 trace `replacementHintFor`/`endSession`（+6.43 s）后等 0.9 s，于 +7.33 s 执行 `adb kill-server` 7 s（`adb start-server` 与 5 个 reverse 于 +16.63 s 恢复）。服务端 trace：10:49:35 旧会话 `replacementHintFor`/`endSession`；10:49:37 断网 `disconnectViewer`、10:49:38 `expireSession`；10:49:50 重连 `capabilities`；**10:49:52 移动端自动发出新的 `windowPreview.request`/subscribe（未点 `Apply again`）**；桌面 10:49:53 `buildCandidates`/`validReplacementHintFor` 弹出本机批准窗（因断网前自动重试已消费替换提示）→ 10:49:54 `rememberSelectedGrant` → 10:49:55 控制授权恢复相关 handleCommand；手机 +23.31 s 出现 `Window preview request` 本机批准窗（880×632），脚本置顶并点击 `Allow read-only view`（+24.55 s），+27.76 s 恢复到 **`Live since 10:49:56`（`826 × 536`，新 Wails PID 30688/HWND 12455214）**，期间未点 `Apply again`。结论：真实信令中断 → 自动重试跨重连存活 → 本机重新批准后自动回 Live 完整闭环通过；替换提示单次消费后仍需本机重新批准，无人工批准时走上条 60 s 超时卡。随后 End preview、还原 main.go；Wails 正常（当前 PID 18080），主仓/Wails 干净。无产品代码/单测改动（代码仍为 `6023e9e254`）。
- **重编译恢复预算耗尽 E2E（2026-12-19，追加）。** 以与上上条相同的时点（桌面 trace `replacementHintFor`/`endSession` +6.52 s，11:18:40，再等 0.9 s）在 +7.42 s 执行 `adb kill-server` 并保持 **132 s**（超过 120 s 恢复预算；预算自 `ended(recompiling)` 起至约 11:20:40），于 +139.66 s 恢复 adb 与 5 个 reverse。服务端 trace：11:18:40 `endSession`（重编译）、11:18:42 `disconnectViewer`、11:18:51 `expireSession`；恢复后 11:22:18 才重新 `capabilities`（环境重连），**恢复后没有任何 `windowPreview.request`、无本机批准窗、无 `App restarting` 自动续试**。手机在 +142.62 s 显示 “This device isn't connected to the computer. Reconnect, then try again.” + `Try again` / `Back to chat` / `Read-only` 错误卡，此后约 40 s 轮询保持同一状态；说明超过 120 秒预算后重连不再自动发请求，回落手动 Try again（与 Round 21 的 7 秒断网在同一“结束 +0.9 s”击杀时点能发起重试并成功回 Live 对照，本轮隔离了预算过期）。随后 `Back to chat`、还原 main.go；Wails 正常（PID 24040），主仓/Wails 干净。无产品代码改动（代码仍为 `9a5b77aa8e`）。
- **未断 WS 的单次 `request internal_error` 注入 E2E（2026-12-19，追加）。** 为覆盖此前仍缺的纯 request RPC 瞬时失败，临时在 server `request` 入口加入仅测试用的 flag 钩子：文件存在时消费并返回 `WindowPreviewError("internal_error")`，不改契约；重建 server（重启）并打开当前 Wails 探针 `Live 11:27:07`（`826 × 536`，read-only）。11:27:40 写入一次性 flag、追加 main.go 触发重编译；11:27:46.815 桌面 `replacementHintFor`/`finishSession`（旧会话结束）。**11:27:49.419 自动重试 #1 的 `WindowPreviewService.request` 返回 Failure（`WindowPreviewError: The window preview could not be completed.`；`ws.rpc.windowPreview.request` 也 Failure），此刻 flag 被消费；桌面无 `buildCandidates`。** 手机 +9.39 s 已显示 `App restarting`（“The app is recompiling or restarting…” + Apply again/Back to chat），**失败后没有闪现错误卡/Try again、未停止恢复**；约 2.1 s 后 **11:27:51.538 自动重试 #2 `request` Success**、11:27:51.722 subscribe；桌面 11:27:52.596 `buildCandidates`/`validReplacementHintFor`、11:27:54.036 `rememberSelectedGrant`；手机 +13.35 s `Waiting for approval`（记住授权/替换提示自动批准，无本机批准窗），+17.34 s 过渡，+20.09 s 恢复 **`Live since 11:27:57`（`826 × 536`，新 Wails PID 19092/HWND 334352）**，全程未点 `Apply again`/`Try again`。验证纯 request `internal_error` 在 120 s 预算内继续自动重试、UI 连续且不依赖 WS 断开。随后 End preview、还原 main.go；移除 server 测试钩子并重建 server（恢复原 dist chunk；touch 桌面源触发 dev 重建后 server 11:30:42 重启为 PID 37040），确认源码/dist 无 flag 字符串；Wails 正常（PID 24476），主仓/Wails 干净。无产品代码改动（代码仍为 `9a5b77aa8e`）。
- **复核目标进程（2026-12-19）。** 授权、存活检查、激活与输入均复核目标进程身份。独立 Wails 测试保持 HWND 和 PID，传入错误的进程创建时间，激活失败，输入返回 `target_closed`。尚未实测 Windows 回收并复用 HWND。
- **仍待做（C3）。** 自动重试为移动端 2 秒轮询（宿主无服务器端等待状态/进度事件）；`recompiling` 恢复期间的 connection/未知请求瞬时失败已纳入 120 秒预算内自动续试（见上条；真实 adb 断网注入已验证续试跨重连存活并自动重发请求，且重连后及时本机重新批准可自动回 Live；超过 120 秒预算的断网后重连不自动续试并回落 Try again 错误卡；未断 WS 的单次 request `internal_error` 注入下保持 `App restarting` 并在约 2.1 s 后自动续试成功回 Live（见上条））；歧义/过期/不同启动器的回退仅由宿主单测覆盖（真实 E2E 覆盖唯一验证替换与自动恢复）；“返回项目”目前为既有 `Back to chat`/退出预览，未做独立项目页；仅自动项目产物目标（`binary`）参与替换授权，手动选择目标、Web 预览、跨宿主/服务重启恢复未纳入；控制重新审批已核对，但语义/多设备并发仍沿用 C2；C2 首版的其余扩展边界（见 C2 进度记录）、B4 其余真机/弱网/长时资源/遮挡/回退演练仍在后续。

### C1 进度记录 · Wails WebView2 输入隔离实验（2026-12-19）

按 §6.3 对 Wails 实测控制输入路径。实验对象为 Wails v3.1.0 模板 + WebView2 159.0.4402.55 的新开发实例（PID 11532 / HWND 199110），用临时探针页（计数按钮、受控文本框与提交表单、拖动垫、滚动区、文件输入）与遮挡/前台竞争窗口实测；完整方法、数值与限制见 [window-preview-input-isolation](../research/window-preview-input-isolation.md)。探针页已还原，`hello-world-go` 工作区干净；实验后手机预览新实例显示真实工作区界面并结束。

- **结论（有条件通过）**：向 WebView2 的 `Chrome_WidgetWin_1`（或 `Chrome_RenderWidgetHostHWND`）子窗口定向 `PostMessage` 可在目标被遮挡、非前台时完成点击、拖动、ASCII 字符与 Enter 提交（状态与坐标逐一核对，前台保持其它窗口）；但鼠标滚轮只在目标前台或未被遮挡且指针位于目标上时生效。UIA 只读不抢焦点，但 Invoke/Toggle/SetValue/Scroll 等**动作都会把目标带到前台**，不作为后台方案。真实鼠标/`SendInput` 路径在遮挡时点到前台窗口，且在“先检查前台、后延迟注入”的 700 ms 竞争窗口内实测误投。C1 因此只支持**目标窗口定向路径**，系统输入不得用于 P1。
- **对 C2 的硬约束**：不使用 `SendInput`/`mouse_event`/`keybd_event`；每次会话/几何变化重新核验 C3 的窗口身份并解析 WebView2 子 HWND，失败或歧义则禁用控制；每次注入前由 C2 自行核对目标前台、无原生弹窗、可见/未最小化、租约有效与几何一致；失焦/弹窗/最小化/几何变化/用户接管时立即停止、清队列并释放按键。原始定向消息在遮挡、失焦和原生“打开”文件对话框存在时仍能到达旧页面（实测计数继续增加），因此不能以“消息只发给目标”替代这些门控。滚轮仅在前台模式发送；被遮挡时不要用会抢前台的 UIA Scroll 代替。
- **未验证 / 后续**（首版边界；右键/双击/悬停/退格/Tab/Unicode 已由后续 C2 进度记录补验）：仅一个 Wails 模板与一个 WebView2 版本、100% 缩放单屏；`Chrome_WidgetWin_1` 等类名/行为可能随版本变化；非 Wails / 非 WebView2 目标未测。右键/双击/悬停、修饰键、退格/Tab、IME 中文、剪贴板、文本选择、拖出窗口外、负坐标多屏与 125%/150% DPI、窗口 resize/子窗口重建均未测；首版 C2 应限定基础键集与已验证的 Wails WebView2 目标，并逐项补测后再扩大范围。

### C2 进度记录 · 控制租约、定向输入、移动手势与本地缩放首版（2026-12-19，最小闭环验收通过；扩展边界待补）

本轮完成最小控制闭环首版：在只读预览之上增加本地逐次批准的控制租约、窗口定向输入与移动端手势/文字面板。按 §6.3 的 C1 约束，只使用已核验的 WebView2 子 HWND 定向 `PostMessage`，不使用系统级 `SendInput`/`mouse_event`；失焦、租约失效、几何变化、共享结束或输入队列错误都会停止发送并清理按下的按钮。

- **契约、权限与服务端。** [windowPreview.ts](../../packages/contracts/src/windowPreview.ts) 增加请求/授予/输入/释放契约：`requestControl` 最长等待 60 秒，本机批准后签发绑定 `sessionId + epoch + geometryVersion` 的 5 分钟控制租约；[WindowPreviewService.ts](../../apps/server/src/windowPreview/WindowPreviewService.ts) 作为最终权威校验会话归属、观看状态、租约/几何/epoch、单输入者和严格递增 `seq`，拒绝陈旧或乱序输入，清理迟到授权，并在主动释放、会话结束、状态/几何变化、宿主丢失或 5 分钟到期时清除租约并通知宿主释放。输入集合限定为单指左键点击、长按右键、按住/移动/释放、滚轮、最多 64 个 ASCII 字符的文本与 Enter/Backspace/Tab；[rpc.ts](../../packages/contracts/src/rpc.ts)、[clientRpcPermissions.ts](../../packages/contracts/src/clientRpcPermissions.ts) 与 [ws.ts](../../apps/server/src/ws.ts) 接入 `requestControl`/`input`/`releaseControl`，其中控制和输入要求查看+控制双权限，释放仍要求查看权限（失权也可清理）。
- **桌面本地确认与门控。** [WindowPreviewHost.ts](../../apps/desktop/src/windowPreview/WindowPreviewHost.ts) 只在宿主声明控制能力且目标解析到受支持的 WebView2 输入子窗口时允许控制；每次请求用原生确认框询问 `Allow emulator-dev-preview to control this window?`（Deny / Allow control），拒绝、超时或本机焦点离开目标都回 `controlEnded`。确认框自身会拿走前台，因此仅在用户**明确批准**后，若目标仍可见且受支持但不在前台，宿主把刚刚批准的目标恢复前台并重新执行完整门控；这不是输入注入期的抢焦点，控制开始后每 2 秒及每次输入前仍要求目标在前台、无原生弹窗、可见、租约/几何一致。宿主自维护指针按钮状态，拒绝/失焦/释放/停止时调用 `cancelControlInput`，避免卡键。[WindowPreviewHostElectron.ts](../../apps/desktop/src/windowPreview/WindowPreviewHostElectron.ts) 通过 [WindowsForeground.ts](../../apps/desktop/src/electron/WindowsForeground.ts) 的 `FindWindowExW` 子级枚举定位嵌套的 `Chrome_WidgetWin_1`（实际层级为顶层 `WailsWebviewWindow` → `Chrome_WidgetWin_0` → `Chrome_WidgetWin_1` → `Chrome_RenderWidgetHostHWND`，不能只查直接子级），并把归一化坐标映射到子窗口 client 区域执行定向鼠标/滚轮/键盘消息；滚轮按屏幕坐标发送。桌面确认/停止/撤销文案已补中文，其余语言回退英文。
- **移动端手势与键盘。** 新增 [WindowPreviewControlLayer.tsx](../../apps/mobile/src/features/windowPreview/WindowPreviewControlLayer.tsx) 覆盖在视频上，并把纯手势状态机抽到 [windowPreviewControlGestures.ts](../../apps/mobile/src/features/windowPreview/windowPreviewControlGestures.ts)：按 §6.2 内容框把触点换算为归一化坐标，支持单指轻点左键、550 ms 长按右键、显式 Drag 模式的按住/移动/释放（移动按 33 ms 节流；卸载、退出 Drag 或布局失效时发送 `pointer.up`），以及双指竖滑换算为滚轮步进（每 22 px 一步，±120/步）；本轮未实现捏合本地缩放。可由 `desktop-preview:control` 权限的会话在 [WindowPreviewRouteScreen.tsx](../../apps/mobile/src/features/windowPreview/WindowPreviewRouteScreen.tsx) 请求控制；控制中显示 `Controlling`、提示、Drag/Keyboard/Release control，以及可发送 ASCII 文本与 Enter/Backspace/Tab 的键盘面板；用 `KeyboardStickyView` 将控制面板移出 Android IME 遮挡。控制态隐藏只读提示；当直播观看中控制租约被宿主/服务端意外清除时，[viewer.ts](../../packages/client-runtime/src/windowPreview/viewer.ts) 的 `windowPreviewControlEndedFailure` 让 hook 设置 `controlFailure`，显示 `Control ended. The control lease ended. Request control again to continue.`，而主动 Release、暂停、结束、切换会话或已请求停止时不显示该提示。退出、退后台、路由失焦/卸载时 [useWindowPreviewViewer.ts](../../apps/mobile/src/features/windowPreview/useWindowPreviewViewer.ts) 会先释放租约再结束会话，新增错误/状态文案与 24 个移动端文案 key；桌面 4 个确认/权限/提示 key 与移动端 24 个 key 已补入 11 个语言目录（中文已译，其余英文回退），`vp run i18n:check` 通过。
- **测试与静态检查。** 桌面窗口预览与前景窗口套件 5 个文件 **50 个用例**通过（含宿主控制生命周期、拒绝/门控失焦、2 秒存活撤销、停止清理、确认框拿焦点后恢复已批准目标，以及本轮新增的本地租约到期与目标隐藏/几何变化撤销用例）；服务端窗口预览与授权套件 3 个文件 **46 个用例**通过（含控制租约生命周期、单所有者、过期/几何/拒绝路径、双权限断言，及本轮新增的“控制中查看端断连→通知宿主停止”用例）；client-runtime/mobile 窗口预览套件 4 个文件 **56 个用例**通过（含本轮新增的 8 个纯手势状态机用例，覆盖内容框归一化、轻点取消、长按阈值/移动取消、拖动节流与释放、控件拒绝、双指滚轮步进/限幅、长按清除与清理，以及 2 个控制结束提示的纯转移用例，确认意外清除才提示、主动释放/暂停/结束/换会话/停止请求不提示）；全部改动源文件的 `vp run check` 通过。
- **真实端到端（Windows / Electron 44.12.2 / Wails v3.1.0 / Medium_Phone_API_37.0，2026-12-19）。** 在隔离 `.aicodev` 中对 `Desktop Template` 进入 Live（`916 × 536`）。既有测试配对链接只有 `desktop-preview:view`，本次在隔离状态中为 `emulator-dev-preview` 测试会话及其授权链接补上 `desktop-preview:control` 并重连后验证控制；未验证产品内的权限升级/补授入口。手机点 `Request control`，本机出现原生对话框 `Allow remote control?`（按钮 `Allow control` / `Deny`），允许后目标回到前台，手机显示 `Controlling`。实测结果：轻点探针计数按钮使 `C2 counter: 0 → 1`；开启 Drag 后滑动拖动垫使 `C2 drag: phase=up x=224 y=102 moves=13`；先轻点远程文本框使其获得焦点，再打开 Keyboard（面板在 IME 上方可见）、输入并发送 `hello`，远程输入框值变为 `hello`，关闭面板后轻点提交按钮使 `C2 submitted: hello`；通过同一 `sendInput` 路径注入 `wheel deltaY=-240` 使 `C2 scroll: 0.00% → 26.18%`（临时本地桥仅在验证期间存在，验证后已移除，未进入提交）；点 `Release control` 后回到 Read-only，之后的输入返回 false 且滚动/计数不变；再次批准控制后点击共享窗口夺走目标前台，手机约 2 秒内回到 Read-only 与 `Request control`，随后点击计数和注入滚轮均不再生效（计数保持 1、滚动保持 26.18%），最后 `End preview` 返回 Hello 会话。另观察到控制租约满 5 分钟后自动回到只读并重新出现 `Request control`，会话仍保持 Live。本轮在抽出手势状态机后重跑了 Drag 按下→断连释放：手机开启 Drag，Android `input motionevent DOWN` 使探针进入 `phase=down x=164 y=19 moves=0`；保持按下时 `force-stop` 手机 App，宿主随查看端断连停止会话并取消 held pointer，Wails 探针无需手机参与变为 `phase=up x=164 y=19 moves=1`，共享窗关闭；重新启动 App 后回到线程列表/重连，未恢复旧预览。最新 bundle 上复验控制结束提示：焦点被共享窗口夺走后手机显示 `Control ended. The control lease ended. Request control again to continue.` 与 `Request control`；随后再次 `Request control`→允许→点 `Release control`，回到只读且不显示该提示。上述点击/文本/滚轮 E2E 在抽出手势状态机之前完成，抽取后 Drag 按下与断连释放已重跑，其余手势路径由状态机单测覆盖。临时探针页已从 `hello-world-go` 还原，该工作区干净。
- **真实双指与边界 E2E 补测（2026-12-19，第二轮；无产品代码/单测改动）。** 改用 Android 模拟器 gRPC `EmulatorController.sendTouch` 注入真实 Protocol B 双指（方法与原始数据见 [window-preview-multitouch-e2e.md](../research/window-preview-multitouch-e2e.md)），不再依赖 `adb input` 或临时本地桥：两指在远程滚动区并行上滑 100 px，手机手势层实际收到两指 `onResponderMove` 并产生 2 次 `wheel deltaY=-120`，远程滚动条由真实滚轮对照的 14.66% 到 29.33%。同时实测：在 `C2 context area` 真实长按 700 ms，远程 `contextmenu` 计数 0→1（`up b=2`）；手机 Keyboard 面板依次点 Enter/Backspace/Tab，远程 `keydown` 记录 `Enter,Backspace,Tab`；控制中把 Wails 窗口由 1080×632 调为 900×560（媒体几何 916×536 → 860×536），手机回到 Read-only 并显示 `Control ended. The control lease ended. Request control again to continue.` 与 `Request control`，重新批准后按新几何换算坐标真实点击使计数 0→1（`down/up@client 349,154`）。另实测到置顶 Sharing 窗口遮挡 wheel 目标点时注入被丢弃，详见下方限制；临时探针、调试日志与本地桥均已还原/移除，主仓与 `hello-world-go` 干净。
- **遮挡点滚轮回退（2026-12-19，追加）。** 针对 Round 6 发现的“Sharing 窗口盖住目标屏幕点时 Chromium 丢弃 `WM_MOUSEWHEEL`”，新增纯函数 [WindowPreviewWheelTargeting.ts](../../apps/desktop/src/windowPreview/WindowPreviewWheelTargeting.ts)：在目标 WebView 客户区屏幕范围内，从原 wheel 点按 16/32/48/64/96/128/160/192/224/256 px 先水平、再垂直、最后对角寻找最近的未被自身置顶窗口覆盖的点；无可用点或原本未遮挡时保持原点。[WindowPreviewHostElectron.ts](../../apps/desktop/src/windowPreview/WindowPreviewHostElectron.ts) 的 `injectControlInput` 仅把自身 **visible && isAlwaysOnTop()** 窗口（主要是 Sharing）的物理矩形视为遮挡，保留原始触摸坐标与几何映射，只调整合成 wheel 的屏幕目标点；不抢焦点、不改输入通道。实测把位于目标后面的桌面主窗口（319,0,1116×639）计入遮挡会误判所有候选点，过滤为 always-on-top 自身窗口后正确回退。新增 `WindowPreviewWheelTargeting.test.ts` 6 个纯用例（不遮挡/越界保持、水平右/左最小步进、垂直、对角、256px 预算与找不到时回原点）；桌面窗口预览与 `WindowsForeground` 套件 **7 个文件 / 68 个用例通过**（此前 6/62），改动文件 `vp run check` 通过。
- **真实双指遮挡回退 E2E（2026-12-19）。** Wails 探针窗口缩为屏幕 227,0 / 1080×632（PID 10868 / HWND 10292430），Sharing 窗口位于屏幕 600,146–1020,486；手机进入 `Controlling`（`916 × 536`）后，重放此前完全无效的同一真实双指手势（两指 x=690/840、y 1290→1190）：旧锚点屏幕 (991,338) 正被共享窗覆盖，本轮宿主自动向右移 32px 到未遮挡的屏幕 (1023,338)（客户端 `wheel@796,338 dy=100`），远程滚动区从 `0.00%` 变为 `14.66%`。随后在未被遮挡的右侧滚动区重放同一手势，wheel 保持原点客户端 `849,338`（屏幕 1076），滚动 `14.66% → 29.33%`，确认普通路径无回归。两端临时探针已还原（`hello-world-go` 与主仓干净）、控制已释放、预览已结束回到 Hello 线程。
- **本地缩放与平移首版（2026-12-19，追加）。** 新增纯逻辑 [windowPreviewLocalView.ts](../../apps/mobile/src/features/windowPreview/windowPreviewLocalView.ts)：本地视图 `{scale∈[1,4], offsetX, offsetY}` 以布局点为单位、保持内容中心；`Fit to window` 复位到 1× 居中；`Actual size` 按 `1/fitScale` 计算（上限 4×、下限 1×，远端像素与布局点 1:1）；围绕双指焦点的缩放保持该焦点下的内容点不动，平移限制在内容可覆盖视口范围内；内容矩形同时用于反算控制输入坐标。[WindowPreviewLocalViewLayer.tsx](../../apps/mobile/src/features/windowPreview/WindowPreviewLocalViewLayer.tsx) 在只读直播时覆盖接收层：单指拖动平移、双指捏合缩放并随质心平移；[WindowPreviewControlLayer.tsx](../../apps/mobile/src/features/windowPreview/WindowPreviewControlLayer.tsx) 与 [windowPreviewControlGestures.ts](../../apps/mobile/src/features/windowPreview/windowPreviewControlGestures.ts) 把当前本地缩放传入归一化，单击/长按/拖动/滚轮都按缩放后的内容矩形反算；控制模式的双指手势先区分捏合与滚动（16 px 纵向意图、12 px 或 12% 距离变化阈值）：捏合仅本地缩放/平移且不发 wheel，保持平行移动的双指仍按 22 px 步进滚轮。 [WindowPreviewStreamWebView.tsx](../../apps/mobile/src/features/windowPreview/WindowPreviewStreamWebView.tsx) 通过 [window-preview-stream-document.ts](../../apps/mobile/src/features/windowPreview/window-preview-stream-document.ts) / [window-preview-stream.browser.ts](../../apps/mobile/src/features/windowPreview/window-preview-stream.browser.ts) 的 `setViewTransform`（有限数、scale 1–4、offset ±10000 校验）把 `translate(...) scale(...)` 应用到页面 video（origin center）；不改媒体协商、远端画面或宿主输入。[WindowPreviewRouteScreen.tsx](../../apps/mobile/src/features/windowPreview/WindowPreviewRouteScreen.tsx) 增加 `Fit to window` / `Actual size` 与缩放百分比工具条（`Fit` 同时作为复位），本地视图以当前媒体 key 为作用域，新会话/重试回到 100%。新增 3 条移动端文案（`Fit to window`、`Window preview zoom`、`Window preview zoom and pan`）并更新 11 个语言目录（中文：适应窗口、窗口预览缩放、窗口预览缩放与平移）；`Actual size` 复用既有翻译键（中文改为“原始比例”）。`vp run i18n:check` 通过。新增 `windowPreviewLocalView.test.ts` 6 个纯用例，手势测试增加缩放后坐标反算与控制模式捏合/滚动区分 2 个用例，流注入/浏览器测试补充变换校验与应用；client-runtime/mobile 窗口预览套件 **5 个文件 / 66 个用例通过**（此前 4/57），改动文件 `vp run check` 与 `vp run i18n:check` 通过。
- **真实本地缩放/平移与缩放后控制映射 E2E（2026-12-19）。** 在 Wails 探针（1080×632 @ 227,0，远端 916×536，真实设备 1080×2400）上：初始 Live `100%`；真实 gRPC `twopinch 540 1200 60 150` 后本地画面放大到 `221%`（截图见放大、内容居中、工具条同步），只读单指拖动 `(700,1200)→(400,1000)` 后内容向左上平移；点 `Fit to window` 回到 `100%`，点 `Actual size` 到 `223%`。在 `223%` 下申请控制并本机 Allow 进入 `Controlling`，点按按缩放反算的移动坐标 `(116,839)` 命中远端 `C2 counter button`（probe 记录 `up b=0@349,153`，实际按钮中心约 350,154），计数 `0→1`。重新加载 bundle 后再验证控制模式捏合：`Controlling` 下 `twopinch 540 1200 70 150` 本地从 `100%→195%`，探针 `wheel=0`、`scroll=0.00%`（未误发滚轮），按缩放反算点击 `(170,884)` 计数 `1→2` 且 `last=up b=0@350,153`；控制中 `Fit to window` 回到 `100%` 仍为 `Controlling`，随后 Release、End preview 返回 Hello 线程。两端临时探针已还原（`hello-world-go` 与主仓干净）。
- **控制模式双指滚动意图优先（2026-12-19，追加）。** 修正 [windowPreviewControlGestures.ts](../../apps/mobile/src/features/windowPreview/windowPreviewControlGestures.ts) 的 `undecided` 判定顺序：两指建立锚点后，若质心纵向累计位移已达 `WINDOW_PREVIEW_SCROLL_INTENT_SLOP_PX`（16 px），即使同帧两指间距变化超过 `max(12 px, 12%)` 也进入 scroll，不再误判为捏合；只有无滚动意图且间距变化超过阈值才进入 pinch。新增 1 个手势单测（两指从 100→200 px 扩距、质心同帧上移 20 px：判为滚动且本地视图不变，继续上移累计跨过 22 px 后发出 `wheel deltaY=-120`；旧顺序会在第二帧误判为捏合）。手势套件 **11 个用例**；client-runtime/mobile 窗口预览套件 **5 个文件 / 67 个用例通过**（此前 5/66），改动文件 `vp run check` 通过。
- **缩放后双指滚轮与不对称手指滚动 E2E（2026-12-19）。** 探针 Wails 1080×632；Live 100% 后在只读状态真实 `twopinch` 到 **216%**，申请控制并本机 Allow 进入 `Controlling`；按缩放反算的中心手势（移动 x=970/1066、y 1390→1290）双指滚动：probe `scroll 0.00%→14.66%`、`wheel=1`、`last=wheel@808,372 dy=100`，缩放仍为 216%，证明缩放后 wheel 归一化与共享窗遮挡回退共同生效。另在 **264%** 下做粗帧不对称测试：先发一帧建立两指锚点，再单帧同时把间距从 116 px 扩到 180 px（±64 px）并把质心纵移 55 px，随后继续上移；新逻辑保持 **264%** 未误判捏合，probe `wheel=2`、`last=wheel@804,359 dy=100`、`scroll 14.66%→29.33%`。随后 `End preview` 回到 Hello 线程；探针已还原，主仓/Wails 干净。
- **控制文本 Unicode / 设备输入法提交（2026-12-19，追加）。** 解除文本控制的 ASCII-only 限制：[WindowPreviewTextInput.ts](../../apps/desktop/src/windowPreview/WindowPreviewTextInput.ts) 将已提交文本转成 UTF-16 单元后逐个 `WM_CHAR`，支持中文等 BMP 与代理对 emoji，拒绝空/超 64 单元、C0/C1/DEL 控制字符与未配对代理项；[windowPreviewControlText.ts](../../apps/mobile/src/features/windowPreview/windowPreviewControlText.ts) 在移动端 `TextInput` 清洗控制字符与孤立代理项，并在 64 个 UTF-16 单元上限处不拆开代理对。文案改为 `Type text to send` 与 `Uses your device keyboard and input method. Tap Send text to submit; Enter, Backspace and Tab use the buttons.`，11 个移动语言目录同步更新（zh 翻译，其余英文 seed），`i18n:check` 通过。新增桌面 4 个与移动 4 个单测（ASCII/中文/emoji、控制字符、64 单元边界、未配对代理项）；窗口预览测试数更新为桌面 **8 文件 / 72 用例**（此前 7/68）、client+mobile **6 文件 / 71 用例**（此前 5/67），改动文件 `vp run check` 通过。真实 E2E：宿主改动触发桌面 dev 重启后重载移动端，以记住授权打开 916×536 的只读 Live；控制获批后先点远端探针 `C2 key input` 聚焦，再开移动 Keyboard（新 placeholder/hint 已显示），用 Gboard emoji 选择器选入 `🤗` 并点 `Send text`（输入框清空），随后用 `adb shell input text abc` 再发一次 ASCII；远端探针输入值最终为 `"🤗abc"`（emoji 后 ASCII、顺序保持），控制点击仍令 `C2 counter` 0→1、`down=2/up=2`。随后 End preview 回线程，探针还原、Wails/主仓干净。**未验**：模拟器仅有 Gboard LatinIME 英文布局，无法实际做中文输入法组合过程的 E2E；中文 BMP 与代理对由单测覆盖，emoji 经真实设备输入法/文本 RPC/宿主 WM_CHAR 全链路验证。其余修饰键、剪贴板/文本选择/拖出窗口、125%/150% DPI、多屏/负坐标、WebView2 子窗口重建后的重新解析未做真机/模拟器 E2E 验收（长按阈值/移动取消由手势单测覆盖）；双击与悬停已通，见后续条目。
- **旋转/布局变化保持查看中心与平板横屏 E2E（2026-12-19，追加）。** 手机端 `app.config.ts` 全局锁定竖屏（Android 仅在 `smallestScreenWidthDp >= 600` 的平板模式经 `withAndroidTabletOrientation.cjs` 放开 `FULL_USER`）；在手机强行 `user_rotation=1` 只得到 2400×1080 中 letterbox 的竖屏列，不是横屏布局。新增 `reanchorWindowPreviewLocalView(previous, next, view)`：布局尺寸变化时按旧内容矩形求视口中心对应的归一化 (u,v)，保持 scale 并把同一点放在新视口中心（受新边界 clamp）；`WindowPreviewRouteScreen.updateLocalViewSize` 调用它。首次平板横屏实测发现控制模式下 `WindowPreviewLocalViewLayer` 被卸载，布局变化只进入 `WindowPreviewControlLayer` 的内部 layoutRef、`localViewSize` 未更新，导致中心偏移（修复前横屏中心 tap 远端 `608,316`→`582,316`，26 CSS px）；现在 ControlLayer 经 `onLayoutSize` 回报布局，横屏后保持中心且反向恢复一致。新增 2 个 localView 单测（400×300↔300×400 旋转后中心点相等、fit 保持居中）；client+mobile 窗口预览 **6 文件 / 73 用例通过**（此前 6/71），改动文件 `vp run check` 通过。E2E：临时 `wm size 1600x2560`、`wm density 320`（800×1280 dp 平板模式；结束后 reset），平板横屏 2560×1600；平板竖屏预览 Live 9:29:03、Actual 115%、只读单指 pan；控制获批后 adb 点击画面中心 (800,1280) → 远端探针 `last up@608,316`；保持 Controlling 旋转横屏后仍为 **115% / Controlling / 同一 Live since**，点新中心 (1280,800) → 仍 **`@608,316`**；反向转回竖屏再点中心 → 仍 `@608,316`。随后 End preview 并 reset wm size/density 与旋转设置回 1080×2400/420、accel=1、rotation=0；探针还原、Wails/主仓干净。手机手动横屏与工具栏见下文。分屏、折叠屏与 iOS 旋转未验。
- **其他应用置顶窗口遮挡的滚轮回退（2026-12-19，追加）。** 在既有 Sharing-only `ownRects` 回退之外，宿主改为按顶层窗口 z 序判断“目标之前是否有其他可见窗口盖住 wheel 屏幕点”：[WindowsForeground.ts](../../apps/desktop/src/electron/WindowsForeground.ts) 新增 `GetTopWindow`/`GetWindow(GW_HWNDNEXT)` 枚举与 `DwmGetWindowAttribute(DWMWA_CLOAKED)` 跳过 DWM 隐形的 shell/IME 窗口；[WindowPreviewWheelTargeting.ts](../../apps/desktop/src/windowPreview/WindowPreviewWheelTargeting.ts) 新增 `isWheelPointOccludedByHigherWindow` 及 `cloaked` 字段，仍保留 ownRects 与 256px 预算。真实 E2E：Wails 探针 1080×632 @270,0，Live 916×536；本机创建 **WS_EX_TOPMOST|WS_EX_NOACTIVATE 的其他进程窗口**（1010,330–1045,430，覆盖滚动区当前可用点），确认它位于目标之上（屏幕像素为 overlay 颜色、目标仍为 foreground）。未遮挡基线真实双指滚动：probe `scroll 0.00→14.66%`、`wheel=1 last@755,365`；随后相同手势（质心 756,1270 → 屏幕 1025,389）下，宿主判定锚点被该 other-app 窗口覆盖，自动右移 32px 到屏幕 (1057,389)（probe `wheel@787,389`），probe `scroll 14.66→29.33%`、`wheel=2`。期间发现并绕过 Windows “Windows 输入体验”等 **DWM cloaked 全屏 shell 窗口** 在 z 序中高于目标导致全屏误判，cloaked 过滤后恢复正确；还验证 overlay 未置顶时（位于目标之下）不误判（正常直接 wheel）。清理 overlay、End preview、还原探针，Wails/主仓干净。测试：WheelTargeting 与 WindowsForeground 2 文件 10 用例通过；完整桌面窗口预览与 WindowsForeground 套件 **8 文件 / 75 用例通过**（新增 3 个 z-order/ cloaked / 其他应用回退用例，此前 8/72）；改动文件 `vp run check` 通过。
- **双击（double-click）支持与真实双点按 E2E（2026-12-19，追加）。** 此前移动端两次快速点按只发送两次普通 `pointer.tap`（两次 click、无 dblclick）。本轮契约 `WindowPreviewInputEvent.pointer.tap` 增加可选 `clickCount:1|2`；移动端手势状态机在 `WINDOW_PREVIEW_DOUBLE_TAP_MS=300`、`WINDOW_PREVIEW_DOUBLE_TAP_SLOP_PX=24` 内把第二次 primary 点按发送为 `clickCount:2`（同时记录并清除 `lastPrimaryTap`，避免第三击继续配对；移动/长按/多指/拖拽重置）。桌面宿主将 primary tap 改投递到 `Chrome_RenderWidgetHostHWND`：调试确认向旧的 `Chrome_WidgetWin_1` 发送 `WM_LBUTTONDBLCLK` 时 probe 只有两次 click、`dbl=0` 且 `lastDown d=1`，而向 `Chrome_RenderWidgetHostHWND` 发送 down/up→`WM_LBUTTONDBLCLK`/up 后 `detail=2`、`dbl=1`、click +2；第二次 primary tap 因此发送 `WM_LBUTTONDBLCLK`，secondary 仍走原 widget。真实 E2E（探针 1080×700 @270,-34，Live `826 × 536`，Wails PID 18080/HWND 7670972，子窗口 Chrome_RenderWidgetHostHWND 14290206）：`Controlling` 下真实 gRPC 单点 (350,1004) → counter +1；85 ms 间隔两次真实点按 → counter +2、`dbl` +1、`lastDown d=2 b=0@349,154`。过程中发现运行中的 server 使用 4:10 构建的旧 `apps/server/dist`，未含新契约（`clickCount` 被 schema 去掉）；重建 server bundle（`node apps/server/scripts/cli.ts build`，server 11:06:11 自动重启）后新契约生效，临时宿主日志确认第一击无 clickCount、第二击 `clickCount:2`（两次到达相隔 123 ms）。新增 2 个手势用例（快速第二击升级并重置；迟/远/取消不配对）；相关窗预览套件 **14 文件 / 151 用例通过**（client-runtime+mobile 6/76、桌面 8/75，此前 14/149）；server `WindowPreviewService` 15 用例通过；改动文件 `vp run check` 通过。清理：探针与 index 还原、End preview 回线程、Wails 正常；主仓仅本轮 4 个源码/测试文件待提交。**未验**：双击仅支持 primary；三击、双击后拖拽、原生文本选择中的双击选词与触屏双击其它语义未测；悬停见下条。
- **悬停（hover）支持与真实单指移动 E2E（2026-12-19，追加）。** 此前控制模式单指移动在未开 Drag 时被忽略，页面只能靠真实鼠标移动看到悬停。现在 [windowPreviewControlGestures.ts](../../apps/mobile/src/features/windowPreview/windowPreviewControlGestures.ts) 在非拖拽单指移动超过点击阈值后，取消 tap/长按并按 `WINDOW_PREVIEW_HOVER_MOVE_INTERVAL_MS=33` 节流发送无按键的 `pointer.move`；宿主既有分支在未持有 `pointer.down` 时投递 `WM_MOUSEMOVE`（wParam=0），因此页面收到 mousemove/mouseenter/mouseover 与 CSS `:hover`，且不产生 down/up/click。Drag 模式仍发送 down→move→up 的拖动；移动取消长按/点击，抬手不发 up（因无 down）；多指/捏合路径不变。长按取消测试更新为期望一条 `pointer.move`，并新增 hover 节流单测（14 用例，此前 13；窗预览套件 **14 文件 / 152 用例**：client+mobile 6/77、桌面 8/75，此前 151）；改动文件 `vp run check` 通过。真实 E2E：重载移动端后以本机批准打开 Wails PID 24476/HWND 268810（270,-34，1080×700），`Live since 11:37:58`、`826 × 536`，获批 `Controlling`；探针 C2 context area 屏幕矩形 (766,97,270×76) → 客户端中心 (631,169)，按 contentTop=850 映射为移动坐标 (631,1019)。先发真实 gRPC 单指移动 (350,1004)→(631,1019)（10 步/35 ms）：`C2 hover` 由 outside/0 变 inside/enters=1/moves=2，`C2 events` 仍 down=0 up=0 wheel=0 dbl=0，`last=move buttons=0@630,169`，counter 0；再移出到 (300,1150)：outside/enters=2/leaves=2/moves=4，仍 down=0/up=0。随后真实单点 (350,1004)：counter 0→1、down=1/up=1、lastDown d=1，说明悬停与点击互不干扰且无卡键；手机保持 Controlling。清理：End preview、还原探针/index，回 Hello 线程，Wails 正常 PID 24476，主仓仅本轮 2 个移动端文件待提交。**未验**：悬停只在非拖拽单指移动路径验证；抬起后指针停在最后悬停位置，未模拟真实鼠标离开；修饰键+悬停、悬停触发原生 tooltip/拖拽语义、其他浏览器/DPI 未测；控制提示文案已在下条补齐（Move: hover / Double-tap: double-click）。
- **控制提示文案补齐悬停与双击（2026-12-19，追加）。** Round 22/25 已支持双击与悬停，但控制提示仍只写点击/长按/拖动/双指滚动，能力不可发现。将 [window-preview-copy.ts](../../apps/mobile/src/features/windowPreview/window-preview-copy.ts) 的 `controlHint` 更新为 “Tap: click. Move: hover. Hold: right-click. Double-tap: double-click. Turn on Drag to drag. Two fingers scroll. Keep this screen open while controlling.”；11 个移动语言目录同步换 key（旧 `5cd2914f5d438664` → 新 `3894698c3eafa6c5`，en 与其余 9 个英文 seed 用新串，zh 译为“点按：单击；移动：悬停；按住：右键单击；双击：双击。开启“拖动”可拖拽。双指滚动。控制期间请保持此屏幕开启。”）。`node scripts/i18n-check.ts` 通过（web/mobile/desktop catalogs match source），改动文件 `vp run check` 通过；移动窗口预览 5 文件 / 56 用例通过。未改契约/行为；提示沿用既有 `numberOfLines={2}`，文案变长后窄屏可能截断，未另做窄屏视觉验收（后续可调整行数或精简）。本轮及下一轮两次尝试补文本选择 E2E（单测本地输入框 `hello` 的 selection 读数）：第一次本地控制审批/前台门控多次竞争，第二次以单进程脚本重试时 `Window preview request` 审批窗口在屏幕捕获中为空白、UIA 仅见 Pane，物理点击未生效直至审批超时；均已还原探针并退出，文本选择仍未完成 E2E。
- **Ctrl / Shift 修饰键（鼠标与滚轮）首版（2026-12-19，追加；真实 E2E 未完成）。** 此前 modifier 无协议、手势、UI 或宿主注入支持。本轮：`WindowPreviewInputEvent` 的 `pointer.tap/down/move/up/wheel` 增加可选 `shiftKey/ctrlKey`；移动端导出 `WindowPreviewInputModifiers` 与 `withWindowPreviewInputModifiers`（只给 pointer/wheel 加 flag，text/key 原样返回），`WindowPreviewControlLayer` 每次 send 合并当前修饰键，`WindowPreviewRouteScreen` 沿用 `controlKey` 作用域状态在控制栏增加 Shift/Ctrl 切换按钮（开启时 primary 高亮、accessibilityLabel 为 `Shift on`/`Ctrl on`，控制切换/结束自动失效）；新增 Shift/Shift on/Ctrl/Ctrl on 四个文案 key 的 11 个目录（zh：Shift、Shift 已开、Ctrl、Ctrl 已开），`i18n:check` 通过。桌面宿主把 `MK_SHIFT=4`/`MK_CONTROL=8` 合并进鼠标移动、按下、双击、抬起及 `WM_MOUSEWHEEL` 的 wParam，覆盖点击、双击、拖拽、悬停与滚轮；text/key 事件不携带修饰键。新增 1 个 `withWindowPreviewInputModifiers` 单测（tap/move/wheel 加 flag、text/key 原样返回）；手势文件 **15 用例**；窗预览套件 **14 文件 / 153 用例**（client+mobile 6/78、桌面 8/75），连同 server `WindowPreviewService` 为 **15 文件 / 168 用例通过**；改动文件 `vp run check` 通过；server bundle 已重建以保留新契约字段。**真实 E2E 未完成**：本轮 Wails PID 4728 窗口 836,192 1080×720；打开预览后本机 `Window preview request` 审批窗口位于 Wails/其他窗口之后（最小化 Wails 后截屏显示的是别的窗口，SetWindowPos topmost 未见效），`click_approval` 的物理点击命中了错误窗口，直至 60 秒超时；未进入 Live/Controlling，未能验证 DOM `ctrlKey/shiftKey` 或 wheel 修饰。已还原探针/index、`Back to chat` 回 Hello 线程、Wails 正常；主仓仅余本轮修改。**未验**：真实 wParam 位是否被 Chromium 转成 `MouseEvent.ctrlKey/shiftKey` / wheel 修饰、Ctrl+wheel 的缩放 vs 滚动/Shift+click 选择等页面语义、Alt 与键盘组合、macOS/Linux/其他 WebView2；`Shift/Ctrl` 按钮沿用既有 `numberOfLines={2}` 提示布局，未做窄屏视觉验收。
- **输入期间的前台竞争与租约到期（2026-12-19，桌面端）。** 原先 64 个 UTF-16 单元逐个等待 20 ms，整段持锁期间只在入口检查前台。现在每个 Unicode 码点发送前，以及点击和拖动按下前、按键发送字符前，都复核租约截止时间、窗口可见性、前台与 WebView2 子窗口。复核失败时停止后续输入并撤销控制，已按下的键仍发送释放消息。代理对连续投递，文本投递失败也会中止。桌面预览 7 文件 78 用例通过，含 emoji 后失焦、隐藏、到期与目标不可用的模拟中断。仍需在 Wails 实测切窗和子窗口重建。远端停止或释放仍需等待当前输入事件处理完成。
- **本机审批窗可见性（2026-12-19，Electron 验收通过）。** 在独立 Electron 夹具中延迟返回候选窗口，复现首帧时窗口已显示、审批区域仍隐藏。宿主现在等首帧和可信主框架的审批就绪通知都到达后再置顶显示，不抢前台焦点。初始化失败时关闭窗口，按未批准处理。使用测试窗口验证了拒绝、允许后真实采集并停止、初始化失败、显示前后收到超时取消命令，迟到的响应没有重开窗口。超时命令由夹具注入，服务端计时另由测试覆盖。桌面预览与服务端共 8 文件 94 用例通过。尚未在 Android → Wails 链路复验此前被遮挡的场景、Ctrl/Shift 和文本选择，不能断定此前所有空白现象均源于首帧时序。
- **输入中断与修饰键（2026-12-19）。** 本机停止、撤销或采集窗口退出会提前标记关闭，输入逐码点及延迟按下前检查取消。独立 Wails WebView2 测试中，发送 emoji 后取消或由第二个测试窗口抢占前台，后续 62 个字符均未写入。Ctrl、Shift 和组合点击及滚轮的 DOM 标志正确，Shift 点击与独立拖选均选中 [0, 6)。Android 模拟器在 hello-world-go 中 Ctrl+Shift 点击设置打开新窗口，原窗口失焦撤销控制，重新批准后普通点击在原窗口导航。手机端 DOM 验收见下文。
- **重新申请预览（2026-12-19）。** 每次重新申请重置控制请求及错误提示，允许申请控制时隐藏不支持控制的提示。模拟器实测拒绝控制后本机关闭共享，重新申请恢复只读画面，拒绝提示未残留。另已验证批准、点击工作区、主动释放并回到只读。手机结束预览后返回原聊天，桌面共享窗关闭，原 Wails 窗口保留。桌面、服务端、客户端运行时和移动端预览套件共 15 文件 176 用例通过，12 个相关源文件静态检查通过。
- **手机横屏与收起工具栏（2026-12-19）。** 竖屏时可点预览页右上角旋转按钮切换横屏，系统方向设置不变。打开文字键盘时暂回原方向。收起工具栏会关闭拖动与修饰键，保留退出、权限状态、释放控制及展开按钮。横屏时紧凑栏位于左侧中间。Android 手机模拟器连接 hello-world-go 的 Wails 窗口，验证横屏点击设置、收起后点击工作区、侧栏释放回只读、切回竖屏和退出返回原聊天。移动端与客户端运行时预览套件 6 文件 79 用例通过，含旋转坐标和黑边拒绝。iOS 真机仍待验证。
- **横屏手势与键盘（2026-12-19）。** Android 模拟器双指捏合在只读与控制模式分别达到 176% 和 179%。独立 Wails 测试窗口的 DOM 确认 Ctrl、Shift、Ctrl+Shift 三组点击和双指滚轮均带正确标志，Shift 点击和拖动均选中 `hello world` 的 [0, 6)。打开键盘时暂回竖屏并清除拖动与修饰键，按软键盘与输入面板高度同步缩小画面和触控区，顶部保留退出及释放控制。关闭键盘恢复横屏。
- **Android 中文组词（2026-12-19）。** 使用仅作用于 AICodev Dev 的临时输入法，依次调用 `setComposingText` 更新 ni、nihao、你好，再用 `commitText` 确认。远端直到手机点击发送才收到两个字符，选区被替换为 `你好world`，无拼音中间值。Gboard 拼音提示语言包待下载，实际词库候选仍待验。已恢复模拟器键盘设置，移除测试输入法、探针和探针授权，复验原窗口仍可自动恢复只读。移动端及客户端运行时 79 个测试通过。
- **虚拟鼠标 Android 模拟器 E2E（2026-12-20）。** 在 1080×2400 Android 模拟器连接 Wails `Desktop Template`（752×502，视频/页面 1080×720）验证控制菜单「虚拟鼠标」。开启后出现箭头和悬浮面板，光标初值 540,360；在画面内和顶部黑边滑动均按相对位移移动光标，首次 (120,80) 滑动落到 660,439。画面和顶部黑边上的轻点、双击、长按均命中箭头尖端 509,419，产生单击、双击（含首击单击事件）和右键；面板左/右键也分别在该点产生单击和右键。横拖面板底部横条 177 px 后仅面板 bounds 从 x=695 移到 x=518，光标像素位置未变。滚轮上下拖使列表 21%→42%→21%，分别报告向下/向上滚动。当时另行开启「拖动」后由光标所在的蓝色手柄按左键右拖，手柄到 97%，页面报告“拖到终点”且松开后无卡键（该独立开关随后已并入虚拟鼠标，见下条）。横屏旋转后相对滑动将中心光标 540,360 移到 640,360，旋转后的左键按钮点击仍命中 640,360；按返回键回到竖屏。释放控制后虚拟鼠标面板和三键消失，重新开始控制默认直接触控：点 (540,1200) 得到远端 540,360 的单击，未启用虚拟鼠标。回归：移动端窗口预览测试 5 文件 / 60 用例通过，9 个相关源文件 `vp run check` 通过。**未验**：虚拟鼠标下的多指捏合、缩放后的边界与精度、Shift/Ctrl 组合、iOS 和真机；旋转后只复验移动与左键单击，未重验滚轮和拖动。清理：释放控制、恢复竖屏并重置探针为 0/28，手机留在只读预览。
- **快捷按键栏与模式提示（2026-12-20）。** 参考[向日葵控制端 Android 手册](https://service.oray.com/question/16428.html)的远控键盘与工具栏思路，远程键盘面板新增横向「快捷按键」栏：Esc、Del、方向键、Home、End、PgUp、PgDn（契约 `WindowPreviewKey` 扩为 13 种；桌面宿主扩展扫描码表，方向键等扩展键不发送 `WM_CHAR`）。Wails 临时挂接 `keydown` 日志并用真实手机键盘面板逐项触发，DOM 收到 `Escape`、`Delete`、`ArrowLeft`、`ArrowUp`、`ArrowDown`、`ArrowRight`、`Home`、`End`、`PageUp`、`PageDown`；单行输入 `abc` 光标 3→左移 2→Del 后为 `ab`，Home→0、End→2。横向滑动按键条可露出 PgUp/PgDn。控制底栏的可见文字与无障碍标签会显示当前激活工具（如「正在控制, 虚拟鼠标」），收起后的悬浮入口读出「显示工具栏, 虚拟鼠标」。**未提供 Ctrl/Shift 组合键**：Wails 夹具实测 PostMessage 的 `WM_KEYDOWN VK_CONTROL` 未被 WebView2 识别为修饰键（`Ctrl+A` 实际追加 `a`），没有用系统级输入绕过窗口定向约束；剪贴板与系统快捷键仍留待专项评审。回归：移动端窗口预览 5 文件 / 60 用例通过，桌面窗口预览 8 文件 / 85 用例通过（含新增 3 个按键映射用例），服务端 `WindowPreviewService` 15 用例通过，相关 8 文件 `vp run check` 与 `vp run i18n:check` 通过；中文新增「快捷按键 / 左 / 上 / 下 / 右」，Home 使用独立上下文避免与首页 `主屏幕` 冲突。清理：恢复探针日志改动、重置探针到 0/28、恢复只读展开工具栏；自动化 `mobile:audit` 未运行（环境没有 AgentDevice CLI），以 Android `uiautomator` 核对标签与触控边界。
- **拖动并入虚拟鼠标（2026-12-20）。** 直接触控仍保留独立「拖动」开关；开启「虚拟鼠标」后菜单隐藏该开关（当时底栏还有「拖动」，随后改为鼠标快捷键，见下条），指针模式内置拖动，不再需要同时开两个模式。轻点单击、双击、点按面板左右键和按住不动 550ms 右键保持原语义；立即滑动只是悬停移动光标；按住至少 180ms 再滑动时，才在箭头当前尖端按下左键并随相对移动拖拽，松开、取消或第二指加入时释放左键。Android 模拟器（Wails `Desktop Template` 804×536）复验：面板滚轮仍可上下滚页面；立即滑动将箭头移到蓝色手柄仍为 0%；按住 260ms 再横向滑动 620px，手柄到 95%，探针检查「拖到终点 ×1」、事件「拖到终点 95%」；随后不按住立即滑动 320px，仅移动箭头，手柄保持 95% 且触发计数不变，确认左键已释放；在蓝色靶区按住不动 700ms 仍触发「右键 ×1」而未拖拽。手势单测新增 4 例（按住后拖拽与节流、立即滑动仅悬停且静止按住仍单击、长按仍右键且不武装拖拽、双指加入先释放拖拽）；回归移动端窗口预览 5 文件 / 64 用例通过，相关 4 文件 `vp run check`、`i18n:check` 通过；菜单提示更新为「按住片刻再滑动可拖动，按住不动可右键单击」。**未验**：内置拖拽配合 Shift/Ctrl、缩放后的拖拽精度、iOS 和真机；双指取消目前仅单测。清理：关闭虚拟鼠标、释放控制并重置探针，手机留在只读预览。
- **底栏鼠标快捷键（2026-12-20）。** 直接触控与虚拟鼠标共用底栏：移除常驻文字「拖动」按钮，改为鼠标图标按钮直接开关虚拟鼠标。图标使用 Tabler `IconMouse` 并接入 iOS/Android 的 `AppSymbol` 映射；开启时按钮切为主色强调，无障碍标签为「虚拟鼠标已开启」，菜单或底栏关闭后恢复「虚拟鼠标」。直接触控拖动的「拖动」开关只保留在控制菜单，开启虚拟鼠标时菜单仍隐藏它。Android 模拟器重新加载新 bundle 后复验：控制中底栏顺序为状态/虚拟鼠标/键盘/旋转预览/隐藏工具栏/更多，存在「虚拟鼠标」按钮且没有「拖动」按钮；轻点鼠标按钮后箭头光标与悬浮面板出现、状态读出「正在控制, 虚拟鼠标」、鼠标按钮高亮且读作「虚拟鼠标已开启」，键盘按钮仍在原位置；再次轻点恢复直接触控和状态「正在控制」；打开菜单确认直接触控的「拖动」仍可用。回归移动端窗口预览 5 文件 / 64 用例通过，修改的 4 个符号/路由/文案文件 `vp run check`、`i18n:check` 通过；中文新增「虚拟鼠标已开启」。清理：关闭虚拟鼠标、释放控制并重置探针，手机留在只读预览。
- **已知限制与仍待完成。** 双指已用真实多指 gRPC 端到端验证；自身 Sharing 窗口遮挡屏幕点的 wheel 已自动回退到同一目标客户区最近的未遮挡点（见上条），但回退是启发式的：遮挡范围超出 256px 预算、整个目标窗口被其他应用置顶窗口覆盖、或回退点落到不同元素/面板时，仍可能不滚动或滚动非原意区域；其他应用置顶窗口遮挡已通过 z 序检测并实测回退（见上条；cloaked 过滤依赖 DWM，非置顶其他应用切前台时仍由既有控制门控/失焦路径处理，其他测试窗口抢占前台已在桌面端覆盖）。长按右键、Enter/Backspace/Tab、双击与悬停已端到端验证（双击见前条，仅 primary，第二击 detail=2 + DOM dblclick；悬停见前条，非拖拽单指移动→无按键 pointer.move→DOM mouseenter/move）；Unicode 提交文本已支持（见上条），Gboard 真实拼音候选待验，其他修饰键（Ctrl/Shift 点击与滚轮已通过模拟器验收；Alt/键盘组合仍未支持）、剪贴板/拖出窗口、125%/150% DPI、多屏/负坐标、WebView2 子窗口重建后的重新解析未做真机/模拟器 E2E 验收（长按阈值/移动取消由手势单测覆盖）；本地缩放为移动端 1×–4× 的本地变换（不改变远端画面/尺寸；控制模式单指仍用于点击/长按/拖动，不用于平移，缩放不持久、新会话或重试回到 Fit；滚轮/长按/拖动与捏合的区分依赖阈值：控制模式先有 16 px 质心纵向意图才按滚动处理，否则两指扩距超过 12 px/12% 判为捏合，因此先大幅扩距的粗帧仍会进入捏合，慢速混合手势靠阈值可能误分类；布局尺寸变化（Android 平板横屏）的查看中心保持已补并实测，手机预览页手动横屏和收起工具栏已通过 Android 模拟器验收，分屏/折叠屏与 iOS 旋转未验；缩放后的双指滚轮与不对称手指滚动的真实 E2E 已补，见上；新增文案仅中文已译、其余语言沿用英文 seed）；窗口 resize 已实测撤销控制并按新几何重新映射；失焦与 5 分钟到期均观察到 `Control ended` 提示，主动 Release 不提示；本地原生确认框只能由本机用户处理，离线/无人值守不适用；C3 后续边界、B4 其余真机/弱网/长时资源/遮挡/回退演练与 A2 真机验收仍在后续。

## 1. 谁会用它，怎样判断做成了

开发者在手机上让 AI 修改 Go 桌面项目。电脑运行 Wails 开发任务，开发者希望直接看到 Windows 上的真实渲染结果，能验证 Go 绑定、界面交互和重启后的行为，并在同一条对话里描述问题。最终验收以手机上能完成一次“修改、运行、观察、交互、修正”为准。

### 1.1 本机基线

| 对象     | 当前工作区中的事实                                                                                                | 对设计的影响                                                             |
| -------- | ----------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| 桌面项目 | `D:\Code\code-demo\hello-world-go`，Wails 3、Go、React、Vite、WebView2                                            | 可以用同一项目比较浏览器预览和原生窗口预览                               |
| 开发启动 | 项目根目录运行 `wails3 task dev`，窗口标题为 Desktop Template，开发程序为 `bin/go-wails3-shadcn-template-dev.exe` | 启动器、编译器、WebView 子进程和承载主窗口的进程要分开识别               |
| 前端服务 | `http://127.0.0.1:9250/`                                                                                          | 可快速看布局。直接打开网页无法完整验证 Wails 窗口、Go 服务或托盘行为     |
| 手机开发 | AICodev Dev 通过 Metro 8081 或 8082 获取 JS                                                                       | 此端口和桌面应用的视频流彼此独立。发布版手机 App 不需要 Metro            |
| 本地环境 | 本次桌面开发环境使用 13773，Android 模拟器通过 ADB reverse 配对                                                   | 仅为当前测试配置。产品使用已配对环境的实际路由，不写死端口、机器名或路径 |

**可立即使用的替代路径。** 如果当下只要检查页面排版，先启动 Wails，再执行下列命令，在模拟器浏览器访问 `http://127.0.0.1:9250/`。测试结束可单独撤销 9250 转发。页面若调用原生绑定，需回到真实应用验证。

```powershell
adb -s emulator-5554 reverse tcp:9250 tcp:9250
# 仅在结束网页预览后执行下一行
adb -s emulator-5554 reverse --remove tcp:9250
```

### 1.2 建议的用户路径

1. 手机打开对应环境和项目，进入窗口预览。服务端校验权限，桌面核验目标。具备查看和控制权限且唯一匹配可控项目窗口时直接连接。其他情况沿用有效的已记住授权或在主界面选择目标。
2. 手机端从会话工具栏进入预览；尚无会话时，可从项目页筛选菜单进入同一查看器。
3. 桌面主界面右上角显示设备、目标、控制状态和停止共享入口。手机收到首帧后，有权限且目标可控时自动开始控制。
4. 手机点“释放控制”后保持只读，点“开始控制”恢复，无需电脑再次确认。
5. 让 AI 更改一个 React 文案。热更新后直接看到结果。再修改 Go 逻辑触发进程重启，旧画面被清除，用户能看到重新选择或恢复提示。
6. 手机退出预览后释放该观看者资源。桌面端结束共享后所有观看者立即断开。两者均不结束用户自己运行的 Wails 进程。

### 1.3 范围与优先级

| 能力                             | P0 只读                                      | P1 交互                | 后续                               |
| -------------------------------- | -------------------------------------------- | ---------------------- | ---------------------------------- |
| Windows 桌面宿主、Android 查看器 | 单窗口、自动选目标、记住首次授权、单一观看者 | 申请控制、主动收回     | 多窗口、跨平台宿主                 |
| 项目与启动任务                   | 自动识别运行中的项目产物窗口、Web 预览地址   | 识别受管任务的进程重启 | 从项目脚本一键运行和停止           |
| 网络                             | 同机模拟器、同局域网真机分别验收             | 网络切换与重连         | 受控 TURN、外网与隧道场景          |
| 协作                             | 只在本地设备显示画面                         | 返回同一会话继续聊天   | 人工框选、脱敏、确认后作为聊天附件 |
| 调试能力                         | 看真实窗口、通过现有终端看日志               | 操作 UI 验证行为       | 调试器断点、变量和调用栈另立项目   |

## 2. 源码调研与技术选型

### 2.1 Billd Desk 能直接解决什么

本次对照本地 `billd-desk@61aaade`、`billd-desk-server@c73983e`、`aicodev@9a1ec6d897` 和 `hello-world-go@0fd0af6`。下面的路径相对各自仓库。

| 已核对位置                                                           | 观察结果                                                                   | 决定                                                           |
| -------------------------------------------------------------------- | -------------------------------------------------------------------------- | -------------------------------------------------------------- |
| Billd Desk · `electron-main/index.ts`                                | `getScreenStream` 枚举 screen 并保留首个源，主进程使用 nut-js 处理鼠标键盘 | 参考捕获和 IPC 分层。单窗口与输入隔离需要新实现                |
| Billd Desk · `src/utils/network/webRTC.ts`                           | 使用 RTCPeerConnection 和 DataChannel                                      | 参考连接协商、关闭和通道状态处理，先核对依赖与浏览器兼容性     |
| Billd Desk · `src/views/remote/index.vue`                            | Vue 实现远程交互页面                                                       | 提炼手势和坐标映射用例，移动端沿用 React Native                |
| Billd Desk Server · `package.json`                                   | 包含 Socket.IO、Redis、MySQL 和 Sequelize                                  | 独立部署会带来第二套服务与身份维护。首版不引入这些服务         |
| AICodev · `apps/desktop/src/snapShot/DesktopSnapShot.ts`             | 已使用 Electron desktopCapturer                                            | 复用本地窗口选择经验，连续视频单独管理生命周期                 |
| AICodev · `packages/contracts/src/device.ts`                         | DevicePlatform 目前只有 ios、android                                       | 新建应用窗口目标，不伪造 Android 设备，也不扩展所有设备工具链  |
| AICodev · `packages/client-runtime/src/device/stream.ts`             | 有 WebRTC、AVCC、MJPEG 处理，路径与设备 helper 协议耦合                    | 优先复用播放、首帧检测和重连经验。只提取两个场景确实共用的部分 |
| AICodev · `apps/mobile/src/features/devices/DeviceStreamWebView.tsx` | React Native 已嵌入 WebView 承载设备流                                     | 第一轮在现有开发客户端验证视频解码，避免直接新增原生包         |
| Wails · `internal/app/app.go`、`build/config.yml`                    | 支持关闭到托盘，Go 文件变化触发重建                                        | 隐藏、销毁、热更新、进程替换必须分别处理                       |

**取舍。** 如果目标是今天就临时远控整台电脑，可单独试用 Billd Desk。产品集成更重视项目隔离、手机端原生入口和随时撤销，建议从 AICodev 内部实现单窗口预览。整屏捕获即便最终在手机端裁剪，也会把其他窗口的像素传出主机，因此不作为降级路径。

**依赖边界。** Billd Desk 客户端本地 `LICENSE.txt` 标示 MIT，服务端 `package.json` 声明 MIT。首版只参考架构。引入源文件前逐项记录版本、出处、许可文本、原生依赖和发布包归属，并核实服务端完整许可文件。避免复制品牌素材、默认公网服务地址和示例凭据。

## 3. 总体架构

```mermaid
flowchart LR
  subgraph Win["Windows 交互式用户会话"]
    W["Wails 真实窗口"]
    H["AICodev Desktop 主进程<br/>选窗、授权、撤销"]
    C["受限采集页面<br/>视频轨与 PeerConnection"]
    I["本地输入适配器 P1"]
    S["AICodev Server<br/>会话、权限、信令"]
    W -->|指定窗口画面| C
    H -->|一次性捕获许可| C
    H <-->|受限本地通道| S
    C <-->|协商及状态| H
    H -->|校验通过的操作| I
    I -.->|仅目标窗口| W
  end
  M["AICodev 手机端<br/>预览、缩放、控制"]
  M <-->|已认证 RPC 与信令| S
  C -->|WebRTC 视频| M
  M -.->|P1 输入命令经已认证 RPC| S
```

### 3.1 为什么把视频和普通消息分开

- AICodev Server 只处理授权、会话状态、限量信令和首版输入命令。视频帧不进入聊天事件、SQLite、常规 RPC、日志或项目同步。
- 采集端持有视频轨，接收端使用 WebRTC 播放。优先协商双方支持的编码，先验证 H.264 和 VP8，记录真正协商出的编码器与解码器。首版不强制某一硬件编码器。
- Billd Desk 的 DataChannel 是后续降低控制延迟的候选。P1 先用已有认证链路发送低频操作，减少授权重复实现。实测延迟不达标后才引入数据通道，并沿用同一授权、序号和撤销规则。
- 单窗口流与开发框架解耦。未来验证 Electron、Qt、WPF 时沿用同一窗口契约，针对各框架另做捕获兼容性测试。

### 3.2 组件职责与改动范围

| 工作区                    | 拟新增或调整                                                                   | 明确边界                                                     |
| ------------------------- | ------------------------------------------------------------------------------ | ------------------------------------------------------------ |
| `apps/desktop`            | 本地选择器、宿主注册、专用采集页面、共享指示、撤销入口与窗口存活检测           | 只有桌面端知道真实窗口句柄。本地选窗结果不能由远程客户端指定 |
| `apps/server`             | WindowPreviewService，作为 Effect 服务管理会话、权限和信令，RPC 只做解码与转发 | 无桌面宿主时报告不可用。服务重启不恢复活动授权               |
| `packages/contracts`      | `windowPreview.ts`、命令和事件 Schema、能力协商及受保护方法映射                | 只放线协议和轻量验证。旧客户端可继续使用聊天和终端           |
| `packages/client-runtime` | 预览连接状态、RPC 命令、协商流程、重连、坐标变换纯函数                         | 避免把 WebView 或操作系统接口引入共享逻辑                    |
| `apps/mobile`             | 项目与聊天入口、视频查看器、手势、错误和权限状态                               | WebView 仅负责受控媒体页面，长期环境凭据留在原生侧           |
| `apps/web`                | 桌面壳内的共享管理入口、停止操作、状态与设置；后续扩展普通浏览器查看器         | 普通浏览器无法替代宿主授权。托管网页和本地网页按能力展示     |
| `apps/mobile-nitro`       | 首版能力关闭，后续接入相同契约和原生播放适配器                                 | 不显示不可使用的按钮，不自动回退到整屏                       |
| Wails 与模型供应商        | 无需业务代码或 provider 适配器改动                                             | 预览不依赖模型。MCP 或计划任务不能代替本机用户授权           |

## 4. 从选窗到断开的完整流程

### 4.1 本地窗口源

1. 桌面端在已登录的交互式 Windows 会话中注册宿主。优先验证能否沿用桌面启动的本地后端控制通道。若现有通道方向或认证不适合，增加只允许当前用户访问的本地 IPC，使用启动时随机凭据绑定宿主实例。禁止任意网络客户端注册宿主。
2. 用户打开本地窗口选择器时调用 `desktopCapturer.getSources({ types: ["window"] })`。候选列表、完整标题、缩略图和原生句柄留在本机。排除 AICodev 自身、采集页面和授权弹窗。没有可捕获窗口时解释原因。
3. 由本地确认生成随机目标 ID，关联环境、项目、宿主实例、进程启动时间、窗口实例和允许的查看者。标题仅用于展示。同标题、同路径、同 PID 都不能单独作为身份依据。
4. 专用采集页面使用独立 Electron Session、上下文隔离、沙盒及最小 preload 接口。只有该页面的单次捕获请求能得到已批准的源。禁止任意 URL 导航、弹窗、摄像头、麦克风和屏幕源请求。
5. 技术验证首选 Electron 的窗口源与媒体轨组合。若 WebView2 产生黑帧、混入遮挡窗口，或无法稳定将源关联到目标，评估 Windows Graphics Capture 的 HWND 路径，测量从原生帧交给编码器的复制成本。无法证明窗口隔离时停止该平台功能。
6. 在桌面端实际确认后才分享选定源。只显示程序友好名称和项目名。手机端不得浏览系统窗口列表。用户切换窗口必须重新选择并生成新目标。

B2 实现说明：采集页通过独立安全协议 `aicodev-window-preview://preview/` 加载，而不是 `data:` URL（后者在 Electron 中不是安全上下文，无法使用 `getDisplayMedia`）；源过滤、授权与远程友好名称见 B2 记录。当前友好名称取自窗口标题最后一个分隔段；记住授权的进程身份校验由 2026-12-19 的 C3 进度记录补充，受管任务重建仍待后续。

### 4.2 建立会话与回收

```mermaid
sequenceDiagram
  participant P as 手机
  participant S as AICodev Server
  participant H as 桌面宿主
  participant W as 目标窗口
  P->>S: 查询项目能力并申请预览
  S->>S: 验证环境、项目、设备和查看权限
  S->>H: 传递已核验的权限、设备与项目
  H->>W: 验证唯一可控目标或已授权窗口，必要时在主界面选择
  H-->>S: 允许共享或拒绝
  S-->>P: 会话 ID、代次、到期时间
  P->>S: recvonly offer
  S->>H: 校验会话后转交 offer
  H-->>S: sendonly answer
  S-->>P: answer，双方按需交换 ICE 候选
  H-->>P: 视频首帧与持续画面
  P->>S: 首帧后自动请求控制
  S->>H: 校验查看和控制权限后请求租约
  H-->>S: 控制租约与当前几何版本
  P->>S: 带序号与版本的输入
  S->>H: 转交已验证的操作
  H->>W: 再次核对焦点、目标和命中区域
  H->>H: 本地停止时先关闭轨道并撤销控制
  H-->>S: 会话已关闭
  S-->>P: 清屏并返回项目
```

手机发起和桌面主动共享共用同一授权流程。桌面主动共享时先选择项目、设备和窗口，手机确认观看后再创建媒体轨。手机未进入查看器时不持续编码。

| 状态     | 界面表现                                   | 退出条件与清理                                                   |
| -------- | ------------------------------------------ | ---------------------------------------------------------------- |
| 不可用   | 明确提示需要同环境的 Windows 桌面宿主      | 能力变化后重新查询                                               |
| 等待授权 | 显示申请设备和取消按钮，桌面出现确认       | 拒绝、取消或等待 60 秒后关闭申请，重复申请合并                   |
| 正在连接 | 分别报告信令、媒体路径和首帧状态           | 首帧超时提示重试，不显示无限加载                                 |
| 只读     | 可以缩放、旋转手机、返回会话               | 允许申请控制或停止                                               |
| 可操作   | 显示控制者和剩余租期，桌面端有退出入口     | 超时、目标隐藏、手机退后台、断网、撤权均释放输入并回到只读或关闭 |
| 暂停     | 清除旧帧，提示窗口隐藏、锁屏或正在重新编译 | 同一实例可在有效授权内恢复只读。实例变化则重新确认               |
| 已结束   | 显示原因，允许再次申请                     | 停止轨道、关闭 PeerConnection、移除订阅并销毁临时凭据            |

首版建议同时最多一名观看者、一个控制者、一个窗口。查看上限 30 分钟，控制上限 5 分钟，超时显式续期。宿主每 3 秒核对有效租约，连续 10 秒得不到有效续约时本机自行关闭流。明确收到断开、注销或撤销信号时立即停止，不等待超时。实际时间参数需在弱网试验中校准。

### 4.3 Wails 特有的重建和窗口行为

| 事件                     | 识别                                                       | 动作                                                                |
| ------------------------ | ---------------------------------------------------------- | ------------------------------------------------------------------- |
| React 热更新             | 原窗口和进程实例保持不变                                   | 保留视频连接，不弹出新的共享申请                                    |
| Go 重编译                | 原进程退出，启动器可能仍在运行                             | 立即停止旧轨道，撤销控制，清除画面，提示正在等待新窗口              |
| 新程序启动               | 同一受管任务、相同规范化产物路径、可验证的进程关系与新窗口 | P0 重新选取。P1 可在授权内提示一键恢复只读，控制始终重新审批        |
| 同名应用或多个实例       | 匹配不唯一                                                 | 只能回到本地主机选择器，禁止按标题自动挑选                          |
| 最小化、关闭到托盘       | 窗口不可见但进程还活着                                     | 已授权 Wails 窗口最小化时移至屏幕外继续渲染。托盘隐藏或不支持时暂停 |
| 原生文件选择器或额外弹窗 | 焦点转移到另一 HWND                                        | 停止输入，提示有未共享窗口，不自动展示弹窗或其他显示器              |
| 完全退出                 | 进程和对应窗口消失                                         | 释放采集资源。普通手动运行的进程不自动重启                          |

自动连接不保存新的长期授权。目标不唯一时不能按标题猜测。已记住窗口的授权可从主界面撤销。

## 5. 接口、权限和数据模型

以下为拟议契约，命名按实现时的仓库规范收敛。先实现一条只读链路，再扩展输入。所有字段使用 Effect Schema 验证，服务端以当前已认证连接确定身份。

| 拟议方法                       | 参数摘要                                 | 返回值或事件                                   | 权限和约束                                                   |
| ------------------------------ | ---------------------------------------- | ---------------------------------------------- | ------------------------------------------------------------ |
| `windowPreview.capabilities`   | projectId                                | version、available、modes、reason              | 仅返回当前项目能力，不暴露机器上的窗口                       |
| `windowPreview.request`        | projectId、可选 threadId、requestId      | 会话快照（含 sessionId、expiresAt）            | 新增查看权限，核对 thread 属于该项目。相同 requestId 幂等    |
| `windowPreview.subscribe`      | sessionId                                | 初始快照、状态、原因、代次、几何版本           | 校验申请归属，可重新订阅当前快照                             |
| `windowPreview.signal`         | sessionId、epoch、序号、offer 或 ICE     | `{ accepted }`；宿主 answer/ICE/拒绝经订阅下发 | 仅本会话双方，限制大小、数量、有效期，不记录内容             |
| `windowPreview.requestControl` | sessionId、epoch                         | pending 或 controlLeaseId、expiresAt           | 控制权限和本地许可同时成立                                   |
| `windowPreview.input`          | 租约、epoch、geometryVersion、seq、event | 已处理序号或拒绝原因                           | 逐次验证目标，过期事件丢弃，不持久化、不重放                 |
| `windowPreview.releaseControl` | sessionId、controlLeaseId                | 只读                                           | 幂等，允许主动归还；宿主也能强制收回                         |
| `windowPreview.stop`           | sessionId                                | closed                                         | 申请者可取消自己的会话，宿主可无条件终止。失权后清理仍可执行 |

本地主机的批准、拒绝、目标变更和紧急停止仅接受受信任本地通道。普通手机、远程网页、MCP 和定时任务均不能调用批准接口。

B1 已按上表实现只读五方法（`capabilities/request/subscribe/signal/stop`）；控制四方法保留为 C2 设计。B1 的 `request` 不再区分 pendingId 与 sessionId，订阅和信令统一使用会话 ID；宿主侧只能通过本地通道回应，线上没有批准 RPC。

B2 沿用上述线上契约，不新增批准 RPC：桌面主进程经本地 fd 8/9 通道接收申请与停采命令、回传审批/信令/状态/结束事件；审批与采集只发生在桌面独立窗口。查看器设备标签暂为通用“已配对设备”，B3 再接入稳定设备标识与权限入口。

### 5.1 示例协议

```json
{
  "kind": "preview.state",
  "version": 1,
  "sessionId": "example-session",
  "epoch": 3,
  "state": "viewing",
  "mode": "view",
  "source": { "label": "Desktop Template" },
  "geometry": { "version": 7, "widthPx": 1280, "heightPx": 800 },
  "controlAllowed": false
}
```

上面是字段语义示意；B1 的线上 Schema 以 `windowPreview.ts` 为准，状态事件由 RPC 信封携带。

下例为后续另行获得控制授权后的单次点击。示例 ID 不具备实际访问能力。

```json
{
  "kind": "pointer.tap",
  "sessionId": "example-session",
  "epoch": 3,
  "controlLeaseId": "example-control",
  "geometryVersion": 7,
  "seq": 42,
  "x": 0.5,
  "y": 0.25,
  "button": "primary"
}
```

- `epoch` 在重新建立媒体连接或更换目标时递增，拒绝上一代信令、旧输入和迟到的异步结果。重新授权后重新生成控制租约。
- `geometryVersion` 在尺寸、裁剪区域、缩放或 DPI 改变时递增。客户端必须确认新几何信息并看到对应画面后再允许控制。无法识别帧版本时暂停输入，等待重新协商。
- `seq` 在单个租约内单调递增，生命周期内去重。移动事件可合并，按下、抬起和取消事件要有序。断线后丢弃队列，禁止自动补发点击。
- 会话只保存在内存，绑定环境、项目、已认证用户、设备会话、桌面宿主实例和目标实例。服务重启后回到未共享状态。
- 信令传输使用现有认证与路由。建议 SDP 单条上限 64 KiB、ICE 单条 4 KiB、每代最多 128 个候选，按实际跨网测试调整。只接受白名单消息类型，不提供任意 URL 代理。

### 5.2 权限与可见性

拟新增 `desktop-preview:view`、`desktop-preview:control`。建立专门权限，避免已有网页预览权限自动扩展到操作系统窗口。旧配对、访客、公开链接、自动化身份默认均不具有这两项能力。对已配对设备提供升级授权入口，明确告知用户是否需要重新配对。

- B1 状态（2026-12-18）：两项权限已定义，仅管理会话持有，标准配对、旧会话、访客与 MCP 均不授予；配对/权限列表中的可见入口与升级授权提示留待 B3。只读五方法中，`capabilities` 要求读取权限，`request/subscribe/signal` 要求查看权限，`stop` 只要求读取权限并由服务端核对归属，确保失权后仍能清理。`desktop-preview:control` 在 C2 前没有可用方法。
- B2 状态（2026-12-18）：权限集合与授权范围不变；本地审批/拒绝不经过 RPC，桌面宿主只通过受信本地通道响应；B3 仍负责移动端入口、设备标签与升级授权提示。`desktop-preview:control` 仍没有可用方法。
- 合约加入权限集合和 `CLIENT_GUARDED_RPC_SCOPES`。客户端使用 `permissionAtom` 隐藏无权入口，命令经 `createEnvironmentRpcCommand` 发送，原始 RPC 留在 rpc 层。服务端始终独立验证。
- 控制要求查看权限和控制权限同时有效。若现有映射一次只表达一个 scope，第二项约束必须在服务层补齐并测试。
- 环境列表、最近项目和线程切换都不得继承上个目标。已共享 A 环境时切换到 B 环境，立即停止 A 的控制，清空 A 画面。
- 审计只保留开始、结束、设备标识摘要、时长、撤销原因和错误类别。禁止记录画面、键盘内容、完整窗口标题、ICE 候选、SDP、令牌及用户文件路径。
- 首版不向模型暴露帧或操作工具。后续若引入“截图发给 AI”，单独走预览、裁剪、确认、附件权限与删除流程。不得自动将连续画面作为模型上下文。

## 6. 移动端交互与 Windows 输入

### 6.1 查看器布局

**2026-12-20 已在 Android 模拟器验收。** 参考[向日葵 Android 远程工具栏](https://service.oray.com/question/16428.html)按需展开工具的交互。连接后竖屏只保留底部一排操作，顶部不叠加控件。

```text
┌──────────────────────────────────┐
│                                  │
│           真实桌面窗口           │
│                                  │
│ ● 控制中  拖动  键盘 横屏 全屏 ⋮ │
└──────────────────────────────────┘
```

- 横屏或进入全屏后只显示可拖动的悬浮入口。绿点表示正在控制，灰点表示只读。启用虚拟鼠标、拖动或组合键时保留相应提示。底栏常驻鼠标图标按钮直接开关虚拟鼠标；底栏不再放「拖动」按钮，直接触控的「拖动」只在控制菜单中，虚拟鼠标开启时菜单隐藏它。
- 竖屏默认适应窗口。选择原始比例或适应窗口后自动收起菜单。旋转时保持查看中心，重新计算黑边。Android 返回键优先收起输入面板和工具菜单，再退出手动横屏或全屏。
- 只读模式单指平移、双指缩放。默认直接触控的控制模式单击左键、长按右键、双指竖滑滚轮，双指捏合仍仅控制本地缩放；直接触控下拖动需要在控制菜单中开启「拖动」模式，取消手势时确保释放。
- 点底栏鼠标图标按钮或控制菜单切换「虚拟鼠标」。开启后按钮高亮并读作「虚拟鼠标已开启」，滑动画面或黑边相对移动光标，轻点、双击、长按或点击面板左右键均作用在箭头尖端。滑动滚轮在光标处滚动，拖动面板底部横条只改变面板位置。指针模式已并入拖动：立即滑动只移动光标，按住片刻再滑动即在箭头处按下左键拖拽，松开或加入第二指时释放；按住不动仍是右键。开启虚拟鼠标时菜单隐藏独立「拖动」开关，关闭后菜单中直接触控的「拖动」开关恢复；释放控制后移除鼠标，新控制会话恢复直接触控。
- 键盘只在用户点按键盘入口后弹出。首轮验证英文、退格、回车和修饰键，中文经本地输入法完成组合后再提交；面板另提供 Esc、Del、方向键、Home、End、PgUp、PgDn 的快捷按键栏。密码框、系统级快捷键、跨应用剪贴板留到专项评审。
- 用户返回聊天、锁屏或将 App 切入后台时立即释放控制并停止播放。恢复时显示旧会话是否仍有效，避免展示上一帧假装实时在线。
- WebView 只加载打包的查看器文档，限定导航、来源和桥接消息结构。不得通过注入任意脚本或传入环境长期令牌来控制播放。
- 新增状态文案接入多语言。运行 `vp run i18n:generate` 和 `vp run i18n:check`，检查中文长文案、系统大字体、安全区、键盘遮挡、屏幕阅读器和横屏。

### 6.2 坐标换算

定义采集内容尺寸为 W × H，查看区域尺寸为 Vw × Vh。第一步移除安全区和工具栏，第二步逆变换手机端缩放、平移、旋转，得到相对查看区域的点 (x, y)。在等比适应模式下使用下面的公式。

```text
scale = min(Vw / W, Vh / H)
left  = (Vw - W * scale) / 2
top   = (Vh - H * scale) / 2
u     = (x - left) / (W * scale)
v     = (y - top)  / (H * scale)
```

仅接受有限数值且 0 ≤ u,v < 1。黑边点按直接忽略，不吸附到窗口边缘。宿主用最新捕获内容边界和客户端区域偏移换算物理像素坐标。不能把视频尺寸直接当成 Windows 逻辑尺寸。移动到负坐标显示器、125% 或 150% 缩放、标题栏和窗口阴影都要验证。

**可复现样例。** 1280 × 800 的画面放入 360 × 640 的区域，内容高度 225，上下各留 207.5。点 (180, 320) 应得到 (0.5, 0.5)，对应约 (640, 400)。点 (180, 120) 在黑边，不能产生任何远程点击。

### 6.3 输入隔离是 P1 的发布门槛

系统级鼠标和键盘事件可能作用于其他应用。单窗口采集只约束画面，不能保证输入也只落在该窗口。Billd Desk 的全局输入实现不能直接作为强隔离控制器。

1. 先验证能否使用目标控件级或窗口定向方式完成 Wails WebView2 的点击、滚动和文本提交。区分原生控件、网页内容和无障碍树。不要假定向顶层窗口发送消息就能覆盖所有应用。
2. 若需要系统输入，标明该模式会占用电脑真实鼠标和键盘。要求本机单独启用，核对目标仍是前台，鼠标落点命中批准窗口或已验证的子窗口，禁止主动抢焦点。
3. 前台检测与系统输入之间存在竞争窗口。若测试存在输入误投，通用单窗口模式只发布只读能力。可另行评审隔离桌面或专用虚拟机，不把全局模拟输入包装成隔离控制。
4. Wails WebView2 定向输入允许目标被其他窗口遮挡或失去前台。目标隐藏、无法继续渲染的最小化、几何更新、用户本地接管或租约失效时，立即停止注入，释放本次远程按住的按钮和修饰键，清空延迟事件。
5. 禁止控制管理员提权界面、登录屏幕及安全桌面，不申请提权或绕过 Windows 输入限制。桌面停止按钮和紧急快捷键必须独立于网络和远端控制链路。

2026-12-19 C1 首轮实验结果见 [window-preview-input-isolation](../research/window-preview-input-isolation.md) 与下方 C1 进度记录：窗口定向消息可完成点击/拖动/文本；系统输入在焦点竞争下会误投，因此 P1 只允许定向路径并要求 C2 自行实现前台/弹窗门控。

## 7. 连接模式、带宽与故障定位

### 7.1 测试网络矩阵

| 场景                          | 控制连接                                                | 媒体验证与失败策略                                                         |
| ----------------------------- | ------------------------------------------------------- | -------------------------------------------------------------------------- |
| 本机 Android 模拟器           | 用 ADB reverse 转发实际环境端口，调试客户端另转发 Metro | 记录 ICE 选中路径和首帧。ADB reverse 不能自动转发 WebRTC 的动态 UDP 流     |
| Android 真机同局域网          | 走用户已授权的局域网配对或现有隧道                      | 真机验证路由器隔离、Windows 防火墙、Wi-Fi 漫游和横竖屏。不能仅用模拟器签收 |
| Tailscale 或远程直连          | 复用已有环境端点与配对                                  | 验证虚拟网卡候选是否能建立媒体，不能凭 HTTP 可达判定视频可用               |
| AICodev Connect 隧道          | 通过现有连接发送授权命令和协商消息                      | 现有 HTTP/WS 隧道不自动成为 TURN。记录直连成功率，分开评估中继成本         |
| 双端 NAT、企业限制 UDP        | 信令可能正常                                            | 支持短期 TURN 凭据和自动选路。已验证本地 Coturn 和 TCP，公网及 TLS 待验证  |
| 多环境或多台手机              | 每个会话锁定一台宿主、一台设备和一个项目                | 拒绝第二名控制者和未授权订阅；更换环境先断开旧会话                         |
| 仅运行无界面的 AICodev Server | 普通 AICodev 功能照常运行                               | 返回缺少桌面宿主，不列举或采集其他登录用户的窗口                           |

[自建 Coturn 的部署步骤](../operations/02_connect-setup.md#optional-coturn-for-mobile-window-preview)包含服务配置、端口和验证方法。环境服务为每次新会话签发短期凭据，桌面批准后才下发给观看端。默认由 ICE 优先选择可用的直连路径，也可通过 `relayOnly` 限制为仅中继。未配置时只使用本地候选。

### 7.2 预算和测量方法

| 指标       | 初始目标                                                 | 如何测                                                                         |
| ---------- | -------------------------------------------------------- | ------------------------------------------------------------------------------ |
| 局域网首帧 | 用户确认后 P95 ≤ 3 秒                                    | 从宿主批准到接收端首次呈现有效视频帧，按同一客户端单调时钟或校正后的时间线计量 |
| 交互响应   | P1 局域网点击到画面改变 P95 ≤ 250 ms                     | 测试页点击切色，录制手机触点与变化帧，至少 100 次，报告中位数和 P95            |
| 画质       | 起步长边 1280、15 fps、约 1.5 Mbps，按实际文字清晰度调节 | 比较代码字号、滚动、拖动和静止页面，记录丢帧、RTT、实际码率                    |
| 资源回收   | 结束后 5 秒内无活动采集轨、编码器或媒体发送              | 查看轨道状态、PeerConnection 统计、进程和网络；连续开关 30 次检查泄漏          |
| 空闲开销   | 未观看时无采集、无定时截图、无视频心跳                   | 与关闭功能基线比较 5 分钟 CPU、GPU、内存与网络                                 |
| 失联止损   | 明确撤销立即停发；宿主与服务失联最长 10 秒               | 分别拔网、终止服务和仅阻断信令，确认独立 P2P 流同步过期                        |

这些数字是第一轮验收目标。基准报告应包含电脑 CPU/GPU、显示器缩放、手机型号、解码方式和网络拓扑。模拟器和宿主争用资源，性能结果不能代替真机。

**流量估算。** 1.5 Mbps 连续传输 1 小时约 675 MB 有效载荷，3 Mbps 约 1.35 GB。双向转发服务器按入站加出站计量约为单条媒体的两倍，另计协议开销、重传及服务商规则。蜂窝网络默认省流，后台停止编码，拥塞优先丢旧帧，不能积压视频导致旧画面上的点击。

### 7.3 面向用户的故障定位

| 表现                             | 先检查                                              | 产品动作                                 |
| -------------------------------- | --------------------------------------------------- | ---------------------------------------- |
| Expo 报 unexpected end of stream | App 记住的 8082 和实际 Metro 8081 是否一致          | 展示开发地址和当前端口；只影响开发客户端 |
| 手机能打开但项目为空             | 环境配对、项目权限和实际后端端口                    | 进入环境设置，保留已打开项目             |
| 聊天可用但无预览入口             | 宿主注册、客户端协议版本、查看权限                  | 分别提示升级、启用共享或在主机授权       |
| 已批准但一直转圈                 | 检查 offer、answer、ICE、接收字节、解码帧和首帧呈现 | 按阶段显示信令失败、媒体不可达或解码失败 |
| 画面静止或黑屏                   | 窗口隐藏、最小化后无法渲染、保护内容或采集故障      | 暂停并清屏，提示本地恢复。禁止切换成整屏 |
| 点击落点偏移                     | 裁剪、DPI、几何版本和缩放                           | 禁用输入，重新同步画面和映射             |
| Go 重启后断开                    | 原窗口已销毁                                        | 提供重新绑定入口，原控制租约作废         |

## 8. 开发排期与可独立验收的任务

估算按一名熟悉仓库的开发者、一个 Windows 宿主和可用 Android 真机计算。人日为净开发量，未含等待评审、采购设备、签名与外网基础设施审批。先执行 A，结果决定是否进入 B。每项为独立工作单元，不要求一次合并。

| 编号 | 任务 / 主要负责人角色              | 前置        | 工作量   | 交付与通过条件                                                                         |
| ---- | ---------------------------------- | ----------- | -------- | -------------------------------------------------------------------------------------- |
| A1   | 桌面工程：窗口采集实验             | 无          | 1–2 人日 | 用 Desktop Template 采集 10 分钟，遮挡、移屏、缩放、最小化、恢复。其他窗口像素不得出现 |
| A2   | 移动工程：媒体实验                 | A1          | 2–3 人日 | Android WebView 收到首帧，能缩放并退出。分别记录模拟器和真机的候选路径、编码、延迟     |
| B1   | 协议与服务端：能力协商、权限、会话 | A2          | 2–3 人日 | 完成只读状态机与宿主失联回收，覆盖越权和旧版本                                         |
| B2   | 桌面工程：本地选窗与停止           | B1          | 2–4 人日 | 仅指定设备能看，桌面拒绝和撤销立即生效，独立采集页无通用 IPC                           |
| B3   | 移动工程：入口、媒体、重连、文案   | B1、B2      | 3–4 人日 | 从已有项目进入，显示真实窗口，能返回聊天、报告失败和重新申请                           |
| B4   | 集成与回归：发布只读试用           | B3          | 2–3 人日 | 真机弱网、资源、遮挡、生命周期、跨项目测试，提交证据与回退演练                         |
| C1   | Windows 工程：输入可行性与隔离     | B4          | 2–4 人日 | 对 Wails 实测焦点竞争、遮挡、拖动、弹窗和文字输入。不能可靠限制目标则停止 P1           |
| C2   | 移动与服务端：控制租约、手势与撤销 | C1          | 4–6 人日 | 最小点击、滚动、拖动和文本闭环。失焦、断连不产生误投或卡键                             |
| C3   | 桌面工程：受管任务重建             | B4          | 2–3 人日 | 新窗口身份确认、歧义处理、返回项目、释放旧轨道。不能只按标题匹配                       |
| D    | 网络与平台扩展                     | B4 后另评审 | 单独估算 | TURN 运维、iOS、Nitro、浏览器、其他操作系统和模型截图分别评审                          |

2026-12-19 状态：A1 与 A2 模拟器完成，A2 真机待补；B1、B2、B3 已实现并完成模拟器端到端验证，自动预览目标与记住窗口授权增量已实现；B4 进行中，已完成目标窗口最小化/隐藏暂停与恢复的宿主修复及模拟器回归，并完成 30 次连续开关、5 分钟空闲基线、完整 30 分钟长时会话与飞行模式媒体路径中断→Try again 恢复演练（`Session timed out` 在 30 分钟上限触发并及时关闭共享窗；30 分钟移动端 PSS 约 1.52–1.57 GB 无持续上升、桌面主进程/服务端有界；媒体中断后共享窗约 6 s 内关闭、恢复后约 9.4 s 回 Live，需用户点 Try again；30 次循环后移动端 PSS 残留与发布版/GC/真机归因、关闭功能 A/B 仍待补；见 B4 进度记录），真机/弱网/完全断网/遮挡/回退演练等仍待补；C3 进行中，已完成窗口进程强身份、多实例歧义与受管任务重建首版（Go 重编译后 App restarting 自动重试并恢复只读、控制重新批准，重编译恢复中的 connection/未知请求瞬时失败在 120 秒预算内持续自动续试并保持 App restarting 卡，真实 adb 断网注入下重试跨重连存活并自动重发请求，且重连后本机重新批准后自动回 Live 已验，超过 120 秒恢复预算的断网后重连不自动续试并回落 Try again 错误卡；未断 WS 的单次 request internal_error 注入下保持 App restarting、约 2.1 s 后自动续试成功回 Live（见 C3 进度记录），完整边界仍待补；C1 已完成首轮 Wails WebView2 输入隔离实验（窗口定向路径有条件通过，系统输入路径不通过，见 C1 进度记录）；C2 首版最小闭环通过模拟器验收：控制租约、定向输入、本地确认/门控与移动手势已完成，真实双指/右键/Enter/Backspace/Tab/resize 重同步、共享窗遮挡点滚轮回退及本地缩放/平移（Fit/Actual/双指捏合/只读平移/控制模式捏合、缩放后点击映射、缩放后与不对称手指双指滚轮）、其他应用置顶窗遮挡滚轮回退（真实 topmost overlay，锚点 +32px、scroll 14.66→29.33%）、Unicode 提交文本（中文/emoji 路径、Gboard emoji→远端输入实测）、双击（真实移动端双点按→detail=2 + dblclick，仅 primary）、悬停（真实非拖拽单指移动→buttonless pointer.move→DOM mouseenter/mouseleave，无 down/up/click）、Ctrl/Shift 鼠标与滚轮修饰键（模拟器点击与双指滚轮已验）与 Android 平板横屏布局变化的查看中心保持（控制模式下 115%，中心远端坐标竖→横→竖均 608,316）已复核（见 C2 进度记录）；手机预览页手动横屏和收起工具栏已通过 Android 模拟器验收，Gboard 拼音候选、Alt/键盘修饰键、多屏前台竞争、真机/弱网/长时资源等扩展项仍待补。

按上述范围，**技术验证 3–5 人日，累计只读试用 12–19 人日，再完成 C1–C3 预计共 20–32 人日**。若 A1 需要原生捕获桥、A2 需要更换移动播放器，或 C1 需要隔离 OS 会话，应先输出实验结果并重新估算，不沿用原排期。

### 第一周的执行清单

- [ ] 记录现状。启动 Wails、确认 Go 绑定和托盘行为，拍下窗口、浏览器预览和开发客户端的差异。
- [ ] 在 AICodev Desktop 做仅本机可见的窗口选择实验。视频预览中放置测试标志，覆盖另一窗口的不同标志，确认无泄漏。
- [ ] 打通最小只读协商，实验只允许本机开发环境和明确批准的测试设备，不公开监听新的无鉴权服务。
- [ ] 先用模拟器跑通，再用 Android 真机复测。记录视频是否真正解码，切后台是否停发，是否可以在不重装 APK 的情况下使用现有 WebView。
- [ ] 评审验证报告。若真实窗口经常黑屏或只能整屏抓取，优先解决采集问题，暂缓控制与产品界面开发。

## 9. 验收与测试计划

### 9.1 首个端到端场景

以下命令供当前 Windows 工作区手工复现。完整手机查看器流程在 B3 后执行；B2 的桌面审批/采集/停止已由桌面子进程路由测试、页面/宿主测试与真实 Electron 夹具覆盖（见 B2 记录）。各长驻任务使用独立终端，`mobile:emulator` 为本地已添加脚本。已有进程时优先复用。无需在第一次查看窗口前修改 Go 项目。

```powershell
# 终端 A：AICodev 桌面开发环境
Set-Location D:\Code\TypeScript\aicodev
vp run dev:desktop --home-dir "$PWD\.aicodev"

# 终端 B：Android 模拟器
Set-Location D:\Code\TypeScript\aicodev
vp run mobile:emulator

# 终端 C：首次安装或原生指纹改变时执行安装，然后运行 Metro
Set-Location D:\Code\TypeScript\aicodev
vp run mobile:install android emulator-5554
Set-Location apps\mobile
vp run dev:client

# 终端 D：确认设备和实际端口。下面的 13773 仅为本机示例
adb devices
adb -s emulator-5554 reverse tcp:13773 tcp:13773
adb -s emulator-5554 reverse --list
Set-Location D:\Code\code-demo\hello-world-go
wails3 task dev
```

1. 确认手机已连接桌面所在环境并选中 hello-world-go。手动验证 WebView2 窗口正常。若查看不到项目，先处理配对，不进入媒体测试。
2. 手机进入 Desktop Template 预览，核对内容、宽高比、当前环境和退出入口。验证自动控制、释放后保持只读及手动恢复。
3. 用无敏感信息的记事本覆盖一半目标，切换窗口、最大化、拖到另一显示器。手机不得出现覆盖物内容，目标不可采集时必须暂停。
4. 修改一处临时 React 测试文案后复原，观察热更新。触发 Go 重编译，确认旧控制权限不再有效。启动另一个同标题窗口，确保不能误连。
5. 进入设置并测试“关闭到托盘”。P0 在电脑操作、手机观察。P1 由手机操作并在电脑核对实际设置，随后还原初始偏好。窗口隐藏时不得显示整机桌面。
6. 分别从电脑撤销、手机退出、断开网络、重启后端。确认摄取和编码停止，Wails 仍由原启动者管理。重新进入需要有效授权。

### 9.2 测试分层

| 层次         | 重点用例                                                               | 证据                                                                                                  |
| ------------ | ---------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| 纯函数与合约 | 黑边、旋转、缩放、负坐标、多 DPI、过期代次、乱序、非法载荷             | 针对性单元测试；样例坐标可重复验证                                                                    |
| 服务端       | 双设备竞争、跨项目订阅、重放申请、撤销后仍有媒体、宿主消失、重复 stop  | Effect 测试时钟与模拟宿主，验证资源只释放一次                                                         |
| 桌面适配器   | 选窗拒绝、遮挡泄漏、同名替换、锁屏、系统弹窗、本地接管                 | 使用无敏感数据的窗口测试夹具，保留受控截图或短录像；B2 另有宿主端口与真实 Electron 审批/采集/停止验证 |
| 移动端       | 触摸映射、后台恢复、路由切换、错误恢复、弱网降级、查看与控制切换       | Android 模拟器和真机各走一轮，记录机型与网络                                                          |
| 兼容性       | 新手机旧服务、旧手机新服务、无 Electron 宿主、访客、跨环境、非目标平台 | 原有聊天、设备流、网页预览、终端与配对不回归                                                          |
| 性能         | 连续 30 分钟运行、连续开关 30 次、闲置和网络切换                       | 首帧和延迟分位数、内存趋势、CPU/GPU、流量和关闭后活动轨数                                             |

按仓库测试规范选择需要长期保留的边界测试。开发中使用 `vp test run <相关测试文件>`、`vp run check <改动路径>`。涉及 Web 或移动界面时分别按 test-aicodev-app、test-aicodev-mobile 做真实客户端验证。提交前检查变更范围，推送前运行 `vp run check:changed`。证据与临时材料不进入源码仓库。

### 9.3 发布和回退

1. 开发构建下默认关闭。桌面发布、移动查看和控制三个能力分开协商，服务器为最终裁决者。
2. 本机测试通过后开放同一局域网只读试用。验证单窗口隔离、明确撤销和无后台流量后，再小范围开放交互。公网与平台扩展另行灰度。
3. 任何非目标画面、注入误投、会话撤销后仍可操作或日志泄露敏感内容均为阻断问题。先本地停发，关闭受影响能力，再分析原因。
4. 回退控制时清理租约和按键，保留已授权的只读流。回退观看时关闭全部轨道和连接。若宿主不可达，依靠本地租约过期终止。首版无持久会话迁移，旧客户端继续使用既有功能。

## 10. 评审需要做出的决定

| 问题                           | 建议默认决定                             | 改变决定的依据                                                   |
| ------------------------------ | ---------------------------------------- | ---------------------------------------------------------------- |
| 是否把两个 Billd 仓库一起部署  | 不引入第二套后端，保留独立原型作技术对照 | 仅当独立部署成为产品目标，重新评估身份、运维、许可和升级成本     |
| 优先整屏还是单窗口             | 从单窗口只读开始                         | 若确需桌面、托盘和多窗口全流程，另设整机共享产品入口与高风险授权 |
| 用户离开电脑后能否首次启动共享 | 首版仅支持已在电脑确认的会话             | 需要无人值守时，优先评估独立工作桌面和受管开发任务授权           |
| 是否必须跨公网                 | 先验证局域网，记录网络覆盖               | 真机蜂窝网络是首发硬需求时，将 TURN 实验提前至 A2 并重新估算     |
| 交互失败怎么办                 | 保留只读，用户通过现有聊天与终端继续调试 | 输入隔离专项测试通过后才开启远控                                 |
| 是否内置断点调试               | 本项仅做界面预览和交互                   | 需要 Go 断点、堆栈、变量时另评估 Delve / DAP 及权限边界          |

## 11. 实现参考

- Electron [desktopCapturer](https://www.electronjs.org/docs/latest/api/desktop-capturer) 与 [Session](https://www.electronjs.org/docs/latest/api/session#sessetdisplaymediarequesthandlerhandler-opts) 用于核对窗口枚举及显示媒体授权。必须以项目锁定的 Electron 版本验证。
- Microsoft [CreateForWindow](https://learn.microsoft.com/en-us/windows/win32/api/windows.graphics.capture.interop/nf-windows-graphics-capture-interop-igraphicscaptureiteminterop-createforwindow) 用于评估指定窗口采集。[SendInput](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-sendinput) 说明系统输入及完整性级别限制，不能据此推定窗口隔离。
- WebRTC [TURN 服务说明](https://webrtc.org/getting-started/turn-server) 用于评估无法直连时的媒体中继。
- AICodev 内部依据包括 `docs/internals/04_environment-auth.md`、`05_remote.md`、`06_aicodev-connect.md`、`09_connection-runtime.md`、`11_mobile-layout.md` 至 `16_performance-regressions.md`。实施前根据改动区域复核最新约束。
- 本地源码对照位置见第 2 节。协议和技术选型以验证结果更新，性能报告应标注实际版本、硬件及测试日期。
