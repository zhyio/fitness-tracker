# 健身计划 · Fitness Tracker

极简、本地优先（local-first）的健身打卡计划 PWA。纯静态 `HTML/CSS/JS`，无构建步骤，无后端，无需登录，直接部署到 GitHub Pages。数据保存在浏览器 IndexedDB（不可用时自动降级到 localStorage），完全离线可用。

> 灵感来自 [zhyio/fitness-plan](https://github.com/zhyio/fitness-plan)。本项目去掉了 Supabase 云同步，改为纯本地存储，因此可以零配置部署，不涉及任何密钥。

## 功能

- **按部位打卡**：胸 / 肩 / 腿 / 背 / 腹 五大肌群，记录动作、组数、次数与重量。
- **今日总览 + 分部位视图**：底部导航在「今日 / 分部位 / 统计」之间切换，右侧快捷按钮直接跳转肌群。
- **动作模板复用**：添加过的动作会记住最近一次的次数 / 重量 / 备注，一键复用。
- **动作要点备注**：每个动作可记录发力重点、动作幅度、呼吸节奏。
- **加练组（overload）**：目标组之外可加 2 组加练，不计入完成百分比。
- **训练统计**：近 7 天、本月训练天数，累计天数，以及历史日历视图。
- **凌晨重置**：过了凌晨 2:00 打开应用，会把前一天已完成的训练归档到历史，并重置今日打卡状态。
- **PWA**：`manifest.webmanifest` + `sw.js`，支持「添加到主屏幕」与离线使用。

## 目录结构

```
fitness-tracker/
├── index.html              # 单页外壳
├── assets/
│   ├── app.css             # 移动端深色 UI
│   ├── app.js              # 视图与交互逻辑
│   ├── store.js            # IndexedDB / localStorage 持久化层
│   └── icon.svg            # 应用图标
├── manifest.webmanifest    # PWA 清单
├── sw.js                   # 离线缓存 service worker
└── tests/
    └── run.js              # jsdom 功能测试（38 项）
```

## 本地运行

```bash
cd fitness-tracker
python3 -m http.server 5179 --bind 127.0.0.1
# 打开 http://127.0.0.1:5179/
```

Service Worker 需要通过 `http(s)://` 访问才会注册（`file://` 不行）。

## 测试

用 jsdom 加载真实页面、驱动真实 UI 并断言行为，覆盖导航、打卡、完成度计算、加练组排除、模板复用、持久化、凌晨重置与 2:00 滚动。

```bash
cd fitness-tracker
npm test
```

## 数据模型

单条记录，结构与参考项目保持一致：

| 字段 | 说明 |
|------|------|
| `user_id` | 单用户标识（本地固定值） |
| `exercises` | 各部位当日动作数组（`chest/shoulder/legs/back/abs`） |
| `custom_exercises` | 各部位动作模板（记忆最近配置与备注） |
| `history` | 归档的历史训练日 |
| `last_reset` | 上次凌晨重置的日期 |
| `updated_at` | 最后更新时间 |

## 部署

推送到 `main` 分支后，在仓库 **Settings → Pages** 选择 `Deploy from a branch`，分支 `main` / `root`。上线地址：

```
https://zhyio.github.io/fitness-tracker/
```
