# 财贸生活（CaiMao Life）核心组件清单与工程架构规范

> 面向 **广东财贸职业技术学院（gdcmxy.edu.cn）** 的跨端校园生活助手（iOS + Android），采用 **Expo (React Native + TypeScript + Expo Router)**，视觉以 [主题配置](src/theme/tokens.ts)（Stringers `dawn-chapter` 暖纸书院风 + 深浅双模）为基础。

---

## 1. 技术栈与工程纪律

- **框架**：Expo SDK (58) + `expo-router` + TypeScript (`strict: true`)
- **动效与手感**：`react-native-reanimated` + `react-native-gesture-handler` + `expo-haptics` + `expo-blur`
- **图标**：`lucide-react-native`（全站唯一图标族，统一 `strokeWidth={1.75}`，严禁使用 Emoji 充当 UI 图标）
- **安全与本地持久化**：
  - 凭据加密存储：`expo-secure-store`（iOS Keychain / Android Keystore，密码绝不回显、绝不进日志）
  - 展示镜像缓存：`@react-native-async-storage/async-storage`（带 `SNAPSHOT_VERSION`，缓存优先渲染，零后台常驻服务）
  - 课表导出：`expo-file-system` + `expo-sharing`（从本地快照 0 请求导出标准 WakeUp CSV）
  - 网络状态检测：`expo-network`（用于柠檬 WiFi 门控，非 WiFi 时直接返回 `offline` 不发探测请求）
- **集中式 Theme Token**：`src/theme/tokens.ts` + `src/theme/ThemeContext.tsx`（支持 `system | light | dark` 实时切换，禁止在业务页面散落硬编码 hex 色值）

---

## 2. 核心设计系统与微交互组件清单 (`src/components/`)

第二列为设计灵感和外部参考示例名。实际运行代码全部位于本项目的 [组件目录](src/components)，构建时无需下载参考文件。

| 组件文件 | 视觉与交互来源 | 职责与 Craft 规格 |
|---|---|---|
| `DawnHaze.tsx` | `主题规范` Dawn Chapter | 顶部 Hero 柔和晨雾三圆晕染（桃/雾蓝/薄荷），仅置于首屏 Hero 后方，不铺满全屏 |
| `FloatingTabDock.tsx` | `liquid-glass-floating-tabbar.tsx` + Liquid Glass | 悬浮 92% 暖白玻璃胶囊底栏 + 弹簧滑动墨黑激活胶囊（`课表/速览/服务/设置`）+ 底部 `110pt` 纸面渐隐遮罩；二级页自动隐藏 |
| `WeekSwitcherSheet.tsx` | `calendar-week-month-morph.tsx` + `multi-detent-spring-sheet.tsx` | 课表头部点击周次平滑展开的多档位阻尼切周面板，支持 1–20 周快选与「返回当前周」 |
| `EnergyRulerChart.tsx` | `主题规范` Page Ruler + `interactive-mini-bar-chart-morph.tsx` | 宿舍近 14 天每日用电刻度柱状图，支持点按与横向划选查看单日用量，选中日以 `#F07A3B` 标亮 + 轻触觉反馈 |
| `RollingFigure.tsx` | `3d-drum-balance-pop-in.tsx` | 电费余量 / GPA / 课程数刷新时的平滑滚筒数字切换（`tabular-nums`，自动遵循 `useReducedMotion`） |
| `DynamicPillToast.tsx` | `dynamic-pill-toast-notification.tsx` | 全局灵动胶囊提示（替代传统 Snackbar），承载刷新结果、剪贴板复制、校园网状态变更提示 |
| `SpringBottomSheet.tsx` | `multi-detent-spring-sheet.tsx` | 通用阻尼底部抽屉，服务于课程详情、单科成绩详情、馆藏复本详情、校园网接入信息与 WakeUp CSV 导出确认 |
| `TickRulerProgress.tsx` | `主题规范` Page Ruler | 刻度进度尺组件（用于学期周次进度、成绩 GPA 比例、综合素质达标进度，替代俗套装饰环） |
| `RatchetRefreshControl.tsx` | DawnUI `Ratchet Refresh` 物理蓝图 | 棘轮阻尼下拉/按钮刷新反馈，附带 `expo-haptics` 轻段落震动 |
| `GuardedSwitch.tsx` | DawnUI `Guarded Switch` + `主题规范` | 带弹性触感的防误触开关（用于 WiFi 门控、课室显示优化、低电费预警开关） |
| `BookCoverCard.tsx` | `主题规范` Glowing Cover | 书脊微阴影 + 柔光投影的图书馆封面组件（ISBN 封面加载失败时优雅回退暖纸渐变默认封面） |

---

## 3. 广东财贸职业技术学院协议适配层 (`src/services/`)

演示模式使用本地样例。实网由设备直接连接相应服务，校方页面和第三方平台可随时调整。具体操作与限制见 [使用说明](docs/USAGE.md)。

1. **教务**。默认走学校统一认证与联奕教务。入口为 [academic-sso.tsx](app/academic-sso.tsx)，只接收指定教务来源的同步消息。课表、成绩与学分快照由 [academic.ts](src/services/academic.ts) 保存。无可用目标时按成绩估算，空教室使用校方教室借用入口。旧版直连适配器保留给相应部署。
2. **图书馆**。保留 [library.ts](src/services/library.ts) 和模拟测试。当前服务页暂停馆藏与借阅接入，本地书架可记录阅读状态。
3. **宿舍电费**。[electricity.ts](src/services/electricity.ts) 管理手动记录、日均、剩余天数与阈值提醒。高级同步使用用户自己的授权会话，过期时需重新授权或改用本地记录。
4. **柠檬 WiFi**。[campusNet.ts](src/services/campusNet.ts) 检查连接类型、识别门户并展示网络状态。网络名判断依赖门户返回的数据，不能替代系统 WiFi 设置。确认目标网络和门户后再登录。

---

## 4. 四大 Tab 与二级页路由规划 (`app/`)

- `app/(tabs)/index.tsx` — **课表**（默认首页）：当天日期 + 当前/浏览周次头、右上角导出 CSV & 刷新按钮、同步/离线时间戳、左右滑切周（只读本地缓存 0 请求）、跨节与撞课分栏课程块、课室 `@` 前缀与精简显示、点击弹课程详情抽屉
- `app/(tabs)/glance.tsx` — **速览**：今日课程卡片（按当前时间自动置灰已结束课程并高亮下节课）、宿舍电费卡片（余电大数字 + 预计天数 + 本月已用 + 14 天刻度柱状图划选 + 快捷记电/同步）、柠檬 WiFi 卡片（三态 + 探测时间 + 接入详情抽屉 + 动作双按钮）
- `app/(tabs)/services.tsx` — **服务**：教务（课程成绩 / 空教室 / 素质学分）、图书馆（开放个人书架）、校园生活（淘宝/拼多多取件身份码 DeepLink 跳转）
- `app/(tabs)/settings.tsx` — **设置**：账号与服务（教务 / 电费 / 图书馆 / 柠檬 WiFi 独立二级配置页 + 右上角联通测试 + 底部保存按钮）、个性化（外观浅/深/跟随系统、课室显示偏好、数据模式：演示模式 / 实网模式）、关于与支持（脱敏请求日志开关与查看、缓存清理、关于页）
- 二级路由（自动收起悬浮底栏）：
  - `app/services/grades.tsx`
  - `app/services/classrooms.tsx`
  - `app/services/quality.tsx`
  - `app/services/library-search.tsx`
  - `app/services/library-loans.tsx`
  - `app/services/library-shelves.tsx`
  - `app/settings/[domain].tsx`（教务/电费/图书馆/校园网/日志/关于）

---

## 5. 验收与测试清单

1. `npx tsc --noEmit` 零错误通过；
2. Vitest 核心单元测试全绿（覆盖：课程名稳定 8 色散列、撞课分栏算法、WakeUp CSV 导出格式、低电费阈值去重预警逻辑、柠檬 WiFi 302 探测状态机、账号切换清缓存隔离逻辑）；
3. 按主题规范检查界面（无硬编码非 token 杂色、无嵌套卡片、无 Emoji UI 图标、暗黑与浅色双模完整映射、SafeArea 与 ≥44pt 触控热区、零密码明文泄露）。
