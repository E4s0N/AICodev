# AICodev 独立化迁移计划

**状态：第一阶段实施中 · 2026-12-20**

**目标：** 用户可在同一台设备上独立安装、运行、更新和卸载 AICodev 与 T3 Code。AICodev 在没有云端账号和中继配置时也能完成本地开发。

## 当前进度与范围

工作区已完成首轮品牌替换，包括小写 `aicodev`、无星双环图标、官网和文档链接。官网目标域名为 `aicodev.cn`，桌面端和 CLI 的发布源已指向 `E4s0N/AICodev`。这些改动尚未发布，安装包、域名部署和各端实机表现仍需验证。

第一阶段交付独立的本地版，保留局域网、直连和 Tailscale。第二阶段按需上线账号、托管 Web 和公网中继。两阶段分别验收，云服务不阻塞本地版发布。下列新标识和子域名均为建议值，尚未确认注册或部署。

## 第一阶段 · 本地版独立运行

### 1. 先切断上游默认连接

- [x] 移除 [服务端遥测](../../apps/server/src/telemetry/AnalyticsService.ts) 的上游默认地址和内置上报凭据。未配置时不发送统计或追踪数据，保留用户关闭选项。
- [x] 在 [Expo 配置](../../apps/mobile/app.config.ts) 中关闭上游 OTA 启动检查，移除原项目的 owner、slug、项目 ID 和更新地址。自有项目、签名和渠道验证完成后再启用。
- [x] 移除 [Nitro 内置配置](../../apps/mobile-nitro/src/cloud/config.ts) 中的上游 Clerk 和中继地址。无云配置时跳过云会话恢复，并在欢迎页提供本地配对入口。
- [x] 清理移动端通行密钥域名以及 Web 和桌面端的上游登录、授权和中继回退地址。检查 [云配置判断](../../apps/server/src/cloud/hasCloudPublicConfig.ts) 与 [服务端配置](../../apps/server/src/cloud/publicConfig.ts)，同时覆盖构建时注入和运行时配置。
- [x] 缺少完整配置时关闭对应的云端入口，明确提示不可用。检查设置、命令面板、CLI、配对二维码、会话分享和 MCP 链接，避免生成上游链接。保留本地认证、设备授权和 AI 提供商自己的登录流程。

**验收：** 在无云配置的正式构建中，记录冷启动、创建会话、局域网配对、检查更新和退出时的网络请求。确认没有自动访问上游认证、托管站、中继、遥测或 Expo 项目。额外测试配置缺失、配置错误和断网场景。

### 2. 分离数据和应用身份

| 对象                 | 当前值                                                        | 拟迁移到                                           |
| -------------------- | ------------------------------------------------------------- | -------------------------------------------------- |
| 用户主目录           | `~/.aicodev`                                                  | `~/.aicodev`                                       |
| Electron 配置目录    | `t3code-v2`、`t3code-dev`                                     | `aicodev`、`aicodev-dev`                           |
| Web 存储             | `aicodev:client-settings:v1`、`aicodev:connection-runtime` 等 | `aicodev:` 前缀，保留版本号                        |
| 桌面应用标识         | `com.t3tools.t3code`、`com.t3tools.T3Code`                    | `cn.aicodev.desktop`                               |
| Expo iOS 和 Android  | `com.t3tools.t3code`                                          | `cn.aicodev.mobile`                                |
| Nitro iOS 和 Android | `cn.aicodev.nitro`                                            | `cn.aicodev.nitro`                                 |
| 深度链接             | `t3code://`、`t3code-dev://`、`t3nitro://`                    | `aicodev://`、`aicodev-dev://`、`aicodev-nitro://` |

- [x] 同步修改 [桌面路径](../../apps/desktop/src/app/DesktopStatePaths.ts)、[Electron 配置目录](../../apps/desktop/src/app/DesktopUserData.ts)、[服务端路径](../../apps/server/src/config.ts) 和开发工作树路径。隔离数据库、附件、设置、日志、密钥、缓存、工作树和工作流。检查旧版自动导入逻辑，避免启动时写入原目录。
- [x] 同步处理移动端安全存储、系统凭据库、后台服务、单实例锁、端口占用和运行时发现。禁止通过旧环境变量或服务发现自动连接原版实例。
- [x] 同步修改安装包与卸载标识、Linux 桌面入口、移动端 App Groups、Widget、分享扩展、推送、协议注册、OAuth 回调和链接白名单。开发、预览和正式渠道分别核对。

#### 可选的旧数据导入

1. 默认创建全新的 AICodev 数据目录。仅在用户主动选择导入后读取旧数据，开发和测试只使用隔离副本。
2. 导入前检查源版本、目标冲突和可用空间。使用一致的 SQLite 快照或已停止写入的副本，避免遗漏 WAL 中的会话记录。
3. 在临时目录迁移 `statev2.sqlite`、附件、设置、快捷键和主题。检查绝对路径、工作树引用以及数据库内的凭据和身份字段。默认不复用登录令牌、设备身份、配对授权或自动执行任务。
4. 校验数据库完整性、会话数量和附件可读性后再切换。目标已有数据时禁止静默覆盖。失败时恢复目标备份，原目录始终保持不变。

**验收：** 覆盖全新安装、两版共存、导入中断、重复导入、升级和单独卸载。确认两版不会串用会话、缓存、协议处理器或后台服务。旧版数据副本在测试前后内容一致。

### 3. 迁移开发包、命令与发布链路

- [x] 将工作区内的 `@t3tools/*` 改为 `@aicodev/*`，中继包 `t3code-relay` 改为 `aicodev-relay`。同步依赖、导入、工作区过滤器、构建配置、锁文件、CI 和测试。保留第三方包名及必要的开源署名。
- [x] 将 [服务端包和命令](../../apps/server/package.json) 及 [CLI 入口](../../apps/server/src/binCli.ts) 从 `t3` 改为 `aicodev`。同步桌面命令安装器、SSH 引导、服务管理、安装脚本、更新包名和帮助文案。确认 npm 名称和发布权限，避免覆盖原版命令。
- [x] 将 `T3CODE_*` 改为 `AICODEV_*`，覆盖启动器、构建变量、示例环境文件和部署配置。旧版数据路径、认证与更新配置不自动继承。
- [x] 项目配置只读写 `aicodev.json` 和 `.aicodev/vcs.json`。升级前请自行迁移旧文件，应用不会改写已有仓库。
- [x] MCP 使用 `aicodev` 和 `aicodev-direct`，移除旧服务名解析。使用旧名称的授权规则、自动化脚本和工具选择器需要同步更新。
- [ ] 核对 [桌面打包](../../scripts/build-desktop-artifact.ts)、GitHub Releases、安装脚本、Linux 包、更新清单、签名及校验和。使用自己的发布凭据和测试渠道验证安装与升级，不复用上游发布任务或商店地址。
- [ ] 同步官网、文档、各端翻译和实际截图。发布前补齐适用于 AICodev 的隐私政策、服务条款及支持渠道，保留 [许可证](../../LICENSE) 和 [商标说明](../../TRADEMARK.md)。

**验收：** 在干净环境中安装并运行 `aicodev`，验证 `start`、`doctor`、`pair`、`service` 和 `update`。原版 `t3` 仍可独立使用。检查安装包内的可执行文件、更新来源、卸载行为和项目配置优先级。

## 第二阶段 · 自有云服务

| 拟用域名                                                   | 用途                         | 上线条件                                           |
| ---------------------------------------------------------- | ---------------------------- | -------------------------------------------------- |
| `aicodev.cn`                                               | 官网、文档与安装入口         | HTTPS、下载链接、政策页面和安装脚本已验证          |
| `app.aicodev.cn`                                           | 托管 Web、设备授权、会话链接 | 登录回调、允许来源、移动端关联文件已验证           |
| `auth.aicodev.cn`                                          | 自有认证租户或认证服务       | OAuth 客户端、通行密钥域名、令牌验证和注销已验证   |
| `relay.aicodev.cn`                                         | 公网中继                     | 自有认证、设备授权、撤销、访问隔离和故障恢复已验证 |
| `api.aicodev.cn`、`docs.aicodev.cn`、`download.aicodev.cn` | 可选的 API、文档和下载站     | 需要独立部署时再启用                               |

- [ ] 确定认证方案，配置自有租户、回调和密钥。旧云账号不自动迁移，设备重新授权。同步更新 Web、桌面、CLI 和两个移动客户端。
- [ ] 基于 [中继实现](../../infra/relay) 部署隔离测试环境，检查账号关联、邮件模板、推送和监控，移除对上游 T3 Chat 账号体系的默认依赖。
- [ ] 验证手机跨网访问、多设备与多环境隔离、授权过期、撤销设备、中继断线重连和本地直连。确认云端故障不会阻止本地启动。
- [ ] 验证自有 Expo 项目的签名、运行时版本和更新渠道，测试回退后再启用 OTA。遥测单独决定是否上线，明确数据范围、保留期限和关闭方式。

## 发布验收与回滚

| 范围         | 发布前证据                                                       |
| ------------ | ---------------------------------------------------------------- |
| Web 与官网   | 本地和托管入口分别验证，检查登录、链接、图标、翻译和请求域名     |
| 桌面         | Windows、macOS、Linux 的安装、共存、协议唤起、升级与卸载记录     |
| 移动端       | Expo 和 Nitro 的 iOS、Android 配对、深度链接、组件和更新来源记录 |
| 服务端与 CLI | 隔离数据目录下的迁移测试、服务发现、连接与命令输出               |
| 代码与文档   | 定向测试、翻译检查、官网构建、发布产物检查和旧标识残留清单       |

每完成一项，在本文记录验证平台、结果和未覆盖项。保留的旧名称应能归因于兼容读取、历史记录、第三方服务或开源署名。未实测的平台保持待验收。

- **数据迁移失败**时停止切换，保留原版目录，恢复 AICodev 目标备份。禁止用旧程序直接打开已升级的数据库。
- **安装或更新异常**时暂停对应渠道，恢复上一版已验证的自有构建和更新清单。首次发布没有可用旧版时撤下故障包。
- **云端异常**时关闭相关入口和下发配置，保留本地模式与直连能力，不回退到上游服务。

## 2026-12-20 实施与验证记录

- 完成工作区包、导入、锁文件、服务标识、环境变量、CLI/npm 启动器、安装脚本、服务单元、资源监控与截图原生辅助程序、CI 仓库保护的同步重命名。Windows 任务计划、Linux systemd 单元和 macOS LaunchAgent 使用独立的 `aicodev` 标识；服务内环境变量也改为 `AICODEV_*`。
- 服务端、Git 引用、MCP、Web、桌面和移动端统一读取 `aicodev.json`，编辑器使用 `/schema/aicodev.json`。
- 本地元数据、移动端 Nitro 连接目录缓存、移动端数据库/通知与原生缓存路径改用独立名称；Web、桌面、移动端和 Nitro 的云端入口继续由完整配置门控，未配置时不初始化对应 Clerk/中继客户端。
- 重新生成 `apps/web`、`apps/mobile`（含 Nitro）与 `apps/desktop` 的翻译目录并通过根目录 `i18n:check`。官网安装脚本副本已由源脚本重新同步。
- 已通过的定向验证包括：服务端 `AICodevProjectFileLoader.test.ts`、`publicConfig.test.ts`、`FeedbackReport.test.ts`，Web 云配置/托管配对/项目配置/设置搜索测试，共享 `promptLinks`、`desktopAppControl`、`t3ProjectFile` 测试，桌面身份/用户目录/后端配置/Electron 协议测试，以及 `vp run check --fix` 对 server、packages、desktop、web、mobile、mobile-nitro 修改源的检查。`build-npm-launcher.test.ts` 在 Windows 的适用用例通过，`install.test.ts` 由平台条件跳过。
- 未完成：正式签名包与干净环境安装、Linux/macOS 原生辅助程序实机验证、Windows 服务/单实例及真实浏览器与移动设备的端到端验收、无云配置正式构建的网络抓包。部分 Windows 本地测试因无法创建符号链接/命名管道或后台进程文件占用而不可判定，不能据此宣称对应平台验收通过。
- 旧深链、历史消息归属、旧 profile、旧分支识别和旧 MCP 名称不再兼容。内部 lint 规则改为 `aicodev/*`。上游署名和引用真实问题的链接保持原址。
- 第二轮域名与 Logo 清理已将生产配置、官网/文档/安全与商标页面、Relay 邮件模板与默认账号地址、指标脚本、测试夹具和发布工作流中的旧域名迁移到 `aicodev.cn` 及其子域名，并将根项目配置改为 `aicodev.json`。打包图标源文件、Web/移动端字标组件与原生图片资源改用 `aicodev` 文件名；重新制作了移动端深色启动页/Nitro 欢迎图，替换了官网、README 和文档中带 “T3 Code” 旧字标的截图（局部修图，非重新截取），并删除了未使用的旧概念图。Android 模块 group、Nitro Kotlin 源目录、KDE/Niri D-Bus 路径与标识、原生日志/队列标签以及移动端测试脚本中的应用 ID 和深度链接一并迁移到 `cn.aicodev.*` / `aicodev`。
- 项目自有名称统一为 AICodev，远程连接功能使用 AICodev Connect。旧托管链接与旧项目 Schema 路由已经移除。线程链接改用 `aicodev-thread`，工具、环境变量和原生模块同步改名。部署时须一起升级客户端和服务端，重新构建原生应用，并更新脚本中的工具名、链接与环境变量。第三方 T3 Chat、上游署名和外部依赖版本保留原名。
- 修复 Android 冷启动红屏：`expo-observe` 的原生模块在启动时强制读取 `extra.eas.projectId`，移除上游 Expo 项目 ID 后仍被静态导入并初始化。现已移除该依赖、JS 导入和 `eas.observe` 配置，崩溃上报入口暂时关闭；待自有 EAS 项目和凭据配置完成后再启用。重新执行开发版 Android prebuild、Gradle debug 构建并安装到 `emulator-5554`，冷启动进入“Add environment”页面，未再出现 `Project ID is required` 或 HostFunction 异常。
- 将原生客户端本地缓存、日志目录和相关构建脚本从 `~/.cache/t3code` 改为 `~/.cache/aicodev`，同时更新测试、文档、场景与 iOS source map 临时文件路径；本机已有缓存已移动到新目录。新的构建日志输出到 `C:\Users\tk\.cache\aicodev\native-clients\logs`。
- 展示名称统一为 `AICodev`：官网和文档站的标题、导航与正文，桌面/Web/移动端及 Nitro 的应用显示名、窗口标题、清单和原生字符串，以及 README、商标、安全文档和用户文档中的展示文案。官网构建产物的标题与导航已核对为 `AICodev`。桌面安装包、AppImage、WSL 运行时和 CLI 发布包的文件名前缀改为 `AICodev-`，同步更新下载器、安装脚本、更新清单、AUR 配方和测试夹具；域名、包名、CLI 命令、环境变量、应用 ID、协议、存储键和内部可执行文件名保持原样。
- 2026-12-21 追加审计：将 GitHub 仓库守卫、安装/更新地址、桌面更新 feed、CI/发布包过滤和文档链接统一到 `E4s0N/AICodev`；修复 `.env.example` 与官网的 `AICODEV_*` 变量、Web 启动主题脚本和其余 Web 存储键、npm 发布元数据的 `aicodev` 字段、移动端场景/工作流误用的桌面 App ID、服务与遥测名称、受管策略路径与模板，以及新生成的 PR 分支前缀。Peer link OAuth 使用 `aicodev-peer-link`，两端应同步升级并重新授权。
- **待部署**：仓库已改用 `aicodev-bin`、`aicodev-nightly-bin`、`aicodev-marketing` 和新的 Cloudflare、AWS 资源名。上线前需准备独立的资源、密钥、角色和权限，确认中继与账号服务支持新路径，并将 `task-cache.aicodev.cn` 绑定到新 Worker。仓库改名不会迁移线上数据。
