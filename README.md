<p align="center"><img src="assets/icon.png" width="104" height="104" alt="财贸生活图标"></p>

# 财贸生活 · CaiMao Life

给广东财贸职业技术学院同学使用的非官方校园助手。打开先看本周课表，在「速览」查看下一节课、记录宿舍余电，或进入校园网认证页。课表和成绩同步后可离线查看。

**[下载 Android v1.0.1 · 13.40 MiB](https://github.com/aci825223/caimao-life/releases/download/v1.0.1/caimao-life-v1.0.1-arm64-v8a.apk) · [全部版本](https://github.com/aci825223/caimao-life/releases) · [iPhone 使用指南](docs/IOS.md) · [逐页说明](docs/USAGE.md) · [隐私与数据](docs/PRIVACY.md) · [开发与构建](#本地开发)**

> 项目由个人维护，与学校、银行及各服务提供方无隶属关系。不提供代登录、缴费或成绩认定服务。学校页面和接口可能变化，课表、成绩、场地和毕业要求请以校方信息为准。

## 第一次打开

> **从旧测试版升级**　v1.0.1 起，公开版使用独立发布证书。已装调试签名版的同学，请先另存课表、手动电费记录和书架笔记，再卸载旧版。卸载会清除应用数据。首次安装可直接下载，后续同签名新版可以覆盖升级。

1. **Android** 点击顶部下载链接，或在 [最新发布页](https://github.com/aci825223/caimao-life/releases/latest) 的 Assets 选择 APK。支持 Android 7.0 及以上的 ARM64 手机，无需 Expo Go。安装前请核对附件的 SHA-256 校验值。
2. **iPhone** 请查看 [iOS 指南](docs/IOS.md)。有电脑可以尝试 Expo Go，独立安装需要相应的 Apple 签名和分发条件。当前没有公开 IPA 或 TestFlight 邀请。
3. 第一次启动会看到**演示数据**。可以先滑动切周，点课程查看教师和教室。示例课表、成绩和电费与个人账号无关。
4. 要看自己的课表，打开 **设置 → 教务系统 → 打开统一身份认证登录**，在学校页面完成验证。返回后确认数据来源和学期。若已到教务首页仍未更新，点底部的「一键同步课表与成绩」。
5. 在 **速览 → 宿舍电费 → 记一笔** 输入「校园e码通」显示的剩余度数。普通使用无需配置接口或提供登录凭据。第一次记录只能建立基准。

## 哪些功能可以用

| 入口 | 能做什么 | 使用条件与限制 |
| --- | --- | --- |
| 课表 | 周视图、撞课分栏、当前时间线、课程详情、WakeUp CSV 导出 | 真实数据需先登录，切周与导出使用本机快照 |
| 速览 | 今日课程、下一节课、剩余电量、14 天用量、预计可用天数 | 估算依赖记录的连续性，应用内提醒需要打开应用 |
| 柠檬 WiFi | 探测联网状态、打开认证门户 | 先连 `GDCM-校园网`，门户返回网络名时才可核对，无法保证在所有机型自动识别 |
| 课程成绩 | 学期筛选、单科详情、GPA 和加权平均 | 未评成绩不计入统计，补考、重修以学校记录为准 |
| 学分 | 培养方案模块或按课程性质汇总的成绩估算 | 估算按成绩记录计数，补考和重修可能重复，不用于判断毕业资格 |
| 空教室 | 通过校方「教室借用」页面查看场地 | 默认教务入口不提供原生全校空教室结果，能否查看取决于学校权限 |
| 图书馆 | 本地书架、阅读进度和笔记 | 馆藏与借阅接入暂缓，保留适配代码与相应测试 |
| 取件 | 跳转菜鸟、淘宝或拼多多 | 由目标应用展示取件码 |
| 设置 | 演示和实网切换、外观、课室显示、预警、缓存与请求日志 | 切换模式和清除缓存会影响本地记录，操作前先看提示 |

### 使用时遇到问题

- **登录页显示代理连接失败**。先用手机浏览器检查学校登录页能否打开。确认当前 WiFi 代理仍可用，或切换网络重试。无需把账号密码交给维护者。
- **登录后课表为空**。确认已经离开演示模式，检查教务网页上的学期与当前周次，再通过统一认证重试。同步成功和学校已排课是两件事。
- **电费会话失效**。高级同步使用临时会话，无法保证有效时长。可以继续使用快捷记录。金额与电量分开处理，只有金额时不能推算剩余度数。
- **安装失败**。先确认手机支持 ARM64、文件下载完整，并检查是否已安装签名不同的同包名应用。先保存手动记录和书架笔记，卸载会清除本地数据。
- **报告问题**。请在 [Issues](https://github.com/aci825223/caimao-life/issues) 附上版本、系统、页面、操作步骤、期望行为与实际现象。公开前遮住姓名、学号、宿舍、课程与成绩。不要上传原始请求、二维码、会话、密钥或导出的个人课表。

## 本地开发

采用 Expo SDK 58、React Native 0.88、TypeScript、Expo Router、Reanimated 与 Vitest。仓库保留运行源码、项目配置、锁文件、图标、配置插件和测试。原生工程由 Expo 生成。无需自建后端即可运行演示模式。

推荐 Node.js 24.3 以上的 24.x 或 26.x，使用 npm 和随仓库提交的锁文件。

```sh
git clone https://github.com/aci825223/caimao-life.git
cd caimao-life
npm ci
npm run typecheck
npm test
npm start
```

- `npm run android` 在配置好 Android SDK、JDK 和设备的电脑上构建调试版。
- `npm run ios` 需要 macOS 和 Xcode。Windows 可以通过 Expo Go 预览或使用 EAS 构建。
- `npx expo export --platform ios` 验证 iOS JavaScript 和资源导出，不会生成可安装的 IPA。
- `npm run build:eas:android` 和 `npm run build:eas:ios` 使用 [eas.json](eas.json) 中的内部预览配置。首次执行需登录并关联自己的 Expo 项目，云端构建会上传项目并可能消耗额度。

### Android 本地构建

本项目在 Windows 使用 JDK 21、Android SDK 37、NDK 27.1.12297006 和 CMake 3.22.1。请配置 `JAVA_HOME`、`ANDROID_HOME`，并将目录放在尽量短的路径。使用 PowerShell 在项目根目录运行以下命令。

```powershell
npm run prebuild:android -- --no-install
Set-Location android
$env:NODE_ENV = "production"
.\gradlew.bat :app:assembleRelease "-PreactNativeArchitectures=arm64-v8a"
```

产物位于 `android/app/build/outputs/apk/release/app-release.apk`。仅支持 ARM64 真机。为常见的 x86_64 模拟器构建时，参数改为 `-PreactNativeArchitectures=x86_64`。如需兼容多种架构可省略此参数，生成的 APK 会变大。

- `npm run prebuild:android` 显式传入 `--no-clean`，在已有原生目录上应用配置。直接运行 Expo SDK 58 的 prebuild 命令可能重建原生目录，请先保管自定义改动。
- [Android 配置插件](plugins/withWindowsShortCmakePaths.js) 开启 R8、资源裁剪、JS 包和原生库压缩，并在 Windows 缩短 CMake 对象路径。减小的是下载体积，安装时需要解压原生库。
- Expo 模板的本地 Release 默认可能使用调试证书。用于分发时请使用自己的专用签名，安全备份密钥并保持后续升级证书一致。不要提交签名文件或密码。参见 [Android 签名文档](https://developer.android.com/studio/publish/app-signing)。
- 在 Android SDK Build Tools 目录已加入 PATH 的情况下，可用 `apksigner verify --verbose --print-certs 文件名.apk` 验签。Windows 可用 `Get-FileHash -Algorithm SHA256 文件名.apk` 比对 Release 附带的校验值。

### 代码导航

| 路径 | 内容 |
| --- | --- |
| [app](app) | 路由、四个主页面、统一认证、各服务和设置 |
| [src/components](src/components) · [src/theme](src/theme) | 可复用控件、主题、字体、动效和触觉反馈 |
| [src/services](src/services) | 教务、图书馆、宿舍电费、校园网、取件跳转与演示数据 |
| [src/storage](src/storage) · [src/state](src/state) | 凭据、按账号隔离的缓存、偏好与日志 |
| [src/utils](src/utils) | 课表布局、成绩统计、CSV、数据解析和提醒规则 |
| [plugins](plugins) · [app.json](app.json) | 原生配置、网络策略和应用跳转声明 |
| [tests](tests) | 纯逻辑与模拟服务回归测试，使用虚构记录 |
| [组件说明](COMPONENTS.md) | 页面职责、设计取舍与检查清单 |

### 贡献与验证

优先提交能复现问题的最小脱敏用例，保持演示模式可用。改动后运行类型检查和完整测试。涉及页面的改动请补充浅色和深色、窄屏和键盘弹出时的检查结果。涉及同步的改动请说明是否实际测试过学校网络，避免将模拟测试结果当作校方服务可用的证明。

功能参考 [kemaolife](https://github.com/EchoPing07/kemaolife)。界面采用暖纸色与衬线数字，设计灵感来自 Stringers 的 Dawn Chapter 和 DawnUI 动效。外部参考样图及示例工程不随项目分发。第三方依赖遵循各自许可证。

## 发布签名与开源许可

本仓库 Android 公开版的签名证书 SHA-256 指纹为 `7906460c6dcdcf199f2c16957fc08fe73986a97247a3110f21ca43628d2b8e17`。每个版本的 APK 文件校验值见对应 Release 附件。

本项目自有代码和文档按 [MIT 许可证](LICENSE) 开源。使用、修改和分发时请保留版权声明与许可文本。依赖及第三方服务仍适用各自的许可与使用规则。
