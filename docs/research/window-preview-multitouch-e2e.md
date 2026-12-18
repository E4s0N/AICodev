# Android 模拟器无 root 多指注入与 C2 边界复测（2026-12-19）

**结论：** Android Emulator 37.3.10 的 gRPC `EmulatorController.sendTouch` 可以不经 root、不写 evdev，直接向 guest 注入真实 Protocol B 多指触摸。C2 用它完成了双指滚轮端到端验证，并复测了长按右键、Enter/Backspace/Tab、窗口 resize 后的撤销与重新映射。**滚轮仍受屏幕点遮挡限制：** 即使 Wails 是前台，只要双指质心映射到的屏幕点被本地置顶 Sharing 窗口覆盖，Wails 页面就收不到 `wheel`；映射到未被遮挡的同页区域才生效（见末节与 [C1 输入隔离实验](./window-preview-input-isolation.md)）。

## 注入方法

1. 通过 `adb -s <serial> emu avd discoverypath` 得到当前 AVD 的 discovery 文件，例如 `…/avd/running/pid_<qemu-pid>.ini`。其中 `grpc.port` 与 `grpc.token` 是本轮可用的端口和 bearer token；**token 是运行时凭证，只应现场读取，不写入仓库或文档**。调用 metadata 为 `authorization: Bearer <grpc.token>`；早期只读 console token（`~/.emulator_console_auth_token`）不能用于 gRPC。
2. 使用 SDK 自带的 `emulator/lib/emulator_controller.proto` 生成客户端（本轮在 `%TEMP%` 的临时 Python target 中安装 `grpcio-tools`，未入库）。`sendTouch(TouchEvent)` 的 `Touch` 字段：`identifier`（0..9，区分手指）、`x/y` 为目标显示器**自然方向像素**（1080×2400 AVD 上即屏幕物理像素）、`pressure`（>0 按下/更新，0 抬起）、`touch_major` 可设 8。
3. 双指滑动采用**每个事件都携带全部活动触点**的完整集合：首事件同时给 `id=0,1` 按下；每次移动同时更新两指；末事件两指 `pressure=0`。只发“增量触点”的变体在本轮未产生滚动（表现为单指点击路径），建议始终使用完整集合。
4. 多指手势由 Android 正常分发给 App 的 React Native responder；滑动速度不必快。本轮 14 步 ×30 ms、两指并移 100 px，手机端 `onResponderMove` 每次都收到两个触点。日志验证时手机 RN 的 `pageX/pageY` 为 dp；本 AVD 为 411.4×914.3 dp（密度 2.625），内容区按 916:536 等比放入 1080×632 物理像素的中央条带。

## C2 实测记录

- **双指滚轮：** 在旧 1080×632 布局中，探针页滚动区的 UIA 屏幕矩形为 `833,322–1133,434`（resize 到 900×560 后换行到 `459,476–759,588`；见下节遮挡说明）。两指初始 `(820,1290)`、`(880,1290)`，上滑到 `y=1190`：手机状态机发出 2 次 `{kind:"wheel", deltaY:-120}`，远程页面先收到真实滚轮对照（14.66%），再收到由双指产生的 2 次 wheel 后滚动条 `14.66% → 29.33%`。原始触摸序列经 `getevent -lt /dev/input/event2` 核对为两 slot 的正常 protocol B。
- **长按右键：** 在 `C2 context area` 中心 `(630,1053)` 保持 700 ms，远程 `onContextMenu` 计数 `0 → 1`，页面全局事件为 `up b=2`（右键）；未触发普通点击。
- **键集：** 手机 Keyboard 面板依次点 `Enter`、`Backspace`、`Tab`，远程 `keydown` 依次记录 `Enter,Backspace,Tab`（3 次）；焦点保持在输入框。
- **resize 重同步：** 控制中把 Wails 顶层窗口从 `1080×632` 调为 `900×560`（媒体几何 `916×536 → 860×536`）后，手机显示 Read-only、`Control ended. The control lease ended. Request control again to continue.` 与 `Request control`；新尺寸出现在顶栏与 Live 信息中。重新 `Request control` 并允许后，按新几何（Wails 客户区 → 手机中央内容条带：x=(screenX−227)×1.2，y=864+screenY×1.2）点计数按钮 `(420,1049)`，远程计数 `0 → 1`（`down/up@client 349,154`）。证明控制随几何变化撤销，且新映射重新同步。
- **遮挡点滚轮：** 在旧 1080×632 布局下，Sharing 窗口占据屏幕 `600,146–1020,486` 且置顶；Wails 前台、滚动区屏幕 `833..1133 × 322..434` 时，把 wheel 点设为共享窗覆盖的 `(991,332)`（页面收不到 wheel、滚动不动）；把双指质心放到共享窗右侧未覆盖的滚动区条带（如 `(1076,334)`，即手机层相对质心 `x≈0.79`）后，页面收到 wheel 并滚动。另以原生 `PostMessage WM_MOUSEWHEEL` 对照：遮挡点 `(700,200)` 不产生页面 `wheel`，未遮挡点 `(1080,200)` 产生 `wheel@853,200`。这与 C1 的遮挡命中结论一致，但在真实产品形态下（本地置顶共享窗恰好压在目标中央）会直接影响默认位置的双指滚动体验。本轮未实现产品级规避；可复现的临时测试脚本留在 `%TEMP%`，探针与调试日志已全部还原。
