# 在 iPhone 上使用财贸生活

本项目使用 Expo SDK 58。GitHub 发布的 APK 只能装在 Android 上。当前没有公开的 TestFlight 邀请或通用 iPhone 安装包。先根据手边设备选一种方式。

| 手边条件 | 推荐方式 | 使用时需要开电脑吗 |
| --- | --- | --- |
| 有 Windows 或 Mac，想先看看课表界面 | Expo Go，要求版本兼容 | 需要，电脑运行本地开发服务 |
| 有 Mac 和 Xcode，想自己调试原生能力 | Xcode 本机签名 | 调试版通常需要开发服务 |
| 有 Apple Developer Program 团队，想邀请少量同学 | EAS 内部分发，先登记设备 | 装好后可独立运行 |
| 只想在 Mac 上检查布局 | iOS 模拟器 | 需要 Mac |
| 只有 iPhone | 等维护者发放有效内测邀请 | 目前无法从本仓库直接安装 |

## 方式一 · Expo Go 预览

1. 电脑安装 Git 和 Node.js。建议用 Node.js 24.3 以上的 24.x 或 26.x。iPhone 从 App Store 安装 Expo Go。确认客户端支持 SDK 58。若提示不兼容，改用下面的原生构建方式。
2. 打开终端，执行以下命令。下载了 GitHub 源码压缩包的同学先解压，在含有 `package.json` 的目录从 `npm ci` 开始。

   ```sh
   git clone https://github.com/aci825223/caimao-life.git
   cd caimao-life
   npm ci
   npx expo login
   npx expo start --go
   ```

3. 在 iPhone 的 Expo Go 登录和电脑 CLI 相同的 Expo 账号。电脑与手机连到同一可信局域网，允许访问本地网络。用系统相机扫描终端的二维码，选择用 Expo Go 打开。不要分享账号密码。
4. 先确认课表和速览能显示示例数据。想接入自己的课表时，进入 **设置 → 教务系统**，使用校方统一认证。留意登录页地址。完成后核对学期、课程和上课地点。
5. 保持终端运行。退出预览后可按 `Ctrl+C` 停止服务。校园网有时会隔离设备，扫码超时可改用个人热点或家庭局域网。

Expo Go 使用自己的原生外壳，无法代表独立包中的外部应用跳转白名单、HTTP 例外和签名权限。建议在独立构建中复测这些能力。详见 [Expo 运行指南](https://docs.expo.dev/get-started/start-developing/)。

## 方式二 · Mac 本地构建

安装 Xcode 及对应 iOS 运行时，完成首次启动设置，准备 CocoaPods。运行 `npm ci` 后，在仓库根目录执行以下命令之一。

```sh
# 默认使用 iOS 模拟器
npm run ios

# 连接自己的 iPhone，解锁并信任电脑
npx expo run:ios --device
```

使用真机时在 Xcode 添加自己的 Apple 账号。需要调整签名时，先在本地副本的 `app.json` 将 `ios.bundleIdentifier` 改成团队可用的唯一标识，再运行 `npx expo prebuild --platform ios --no-clean`。打开生成的 `ios/*.xcworkspace`，选择应用目标，在 Signing & Capabilities 选择自己的 Team 和自动签名。按手机系统提示启用开发者模式。个人团队签名受 Apple 的功能和有效期限制。

## 方式三 · Windows 或 Mac 发起 iPhone 内测构建

适合有开发者团队的维护者。云构建会把构建所需的项目文件传至 Expo，可能消耗构建额度。请在干净的源码副本操作，不要放入个人抓包文件、私有签名材料或本机发布目录。

1. 在本地副本选择团队有权使用的唯一 Bundle ID，检查 `app.json` 的版本和构建号。运行 `npm ci`。
2. 登录 Expo 并关联自己的 EAS 项目。首次关联可能在配置中写入项目 ID。
   ```sh
   npx eas-cli login
   npx eas-cli init
   npx eas-cli device:create
   ```
3. 让每位同学在目标 iPhone 的 Safari 中打开设备登记链接，按提示登记自己的设备。只向受邀同学私下分享链接。不要在公开 Issue 中提交 UDID 或描述文件。
4. 执行 `npm run build:eas:ios`，选择正确的开发团队、证书和已登记设备。本仓库的 `preview` 使用内部真机分发。构建完成后，让名单内的用户在 Safari 打开安装链接。
5. 后续新增设备需要更新描述文件并重新签名或构建。安装失败先核对设备是否在该次构建的名单内、证书是否仍有效、系统版本是否满足要求。

要面向更大范围的用户测试，请单独准备 App Store Connect 应用记录，使用 `production` 构建并经 Apple 的 TestFlight 流程邀请测试者。仓库不会自动上传 Apple 或提交审核。参见 [Expo 内部分发](https://docs.expo.dev/build/internal-distribution/) 与 [Apple TestFlight](https://developer.apple.com/help/app-store-connect/test-a-beta-version/testflight-overview/)。

## 模拟器专用构建

```sh
npx eas-cli build --platform ios --profile ios-simulator
npx eas-cli build:run --platform ios
```

第二步需在有 Xcode 模拟器的 Mac 上执行。模拟器构建无法安装到真实 iPhone。可参考 [Expo 模拟器构建](https://docs.expo.dev/build-reference/simulators/)。

## 验收建议

先试演示模式切换周次、深浅色、成绩筛选和电费记录。再用本人的账号检查校方登录、同步后重启、离线课表、CSV 分享及返回手势。在校园内测试 WiFi 门户，在装有目标应用的真机检查跳转。反馈问题请先阅读[隐私说明](PRIVACY.md)。
