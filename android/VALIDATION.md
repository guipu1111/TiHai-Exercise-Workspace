# TiHai Android — 方案 A 技术验证记录

> 本记录对应 v1.0.0（versionCode 2）。v1.1.0 移动端改版的说明、前后指标与验收见 `../docs/android/v1.1.0/README.md`。

日期：2026-12-18
结论：**技术验证通过，独立 Android 版本已跑通；正式签名 APK 已产出，可直装 Android 手机。**

## 1. 验证目标

确认方案 A 可行：

- 现有 FastAPI / Python 后端能装进 Android 并在本地启动；
- DOCX / PDF 题库解析能在手机内完成；
- 现有网页 UI 能在 WebView 中完整运行；
- 本地系统通知和用户可配置提醒能按时触发；
- 文件选择、数据备份、原生返回键等手机能力可用；
- APK 可构建、安装、启动，数据在重启后保留。

## 2. 技术栈与版本

- JDK 17（Temurin 17.0.21.1）
- Gradle 8.10.2
- Android Gradle Plugin 8.8.0
- Chaquopy 16.0.0
- Android SDK：compileSdk 35 / targetSdk 34 / minSdk 24
- build-tools 35.0.0
- 测试设备：Android 15（API 35）x86_64 emulator，1080×2400
- 内置 Python：3.12，FastAPI 0.115.12，Pydantic 1.10.24，Uvicorn 0.34.3

## 3. 验证结果

| 项 | 结果 | 说明 |
|---|---|---|
| APK 构建 | ✅ | release 53.8 MB，RSA 2048 正式 key 签名（v2），可直接安装 |
| 启动速度 | ✅ | 冷启动到 WebView 加载约 2 秒；Python/FastAPI 约 1 秒启动 |
| 内嵌 FastAPI | ✅ | 由 App 内 Chaquopy 启动 `127.0.0.1:8766`，WebView 加载 `/` |
| 静态页面与 API | ✅ | 网页版 UI、`/api/health`、`/api/banks` 正常 |
| DOCX 解析 | ✅ | 示例题库解析出 2 题，4 选项、答案 B；通过原生文件选择器上传成功 |
| PDF 解析 | ✅ | 示例 PDF 解析出 2 题；通过原生文件选择器上传成功 |
| 手机端 UI | ✅ | 沿用网页版视觉；底部导航（练习/错题/收藏/统计/我的）、答题卡入口、全屏答题页、返回键处理 |
| 提醒中心 | ✅ | 用户可选类型、自定义文字、时间、重复星期/仅一次、单条开关；可编辑、删除、测试；未授权精确提醒时显示引导按钮 |
| 本地通知 | ✅ | Android 通知渠道 `tihai_reminders`；测试通知和真实提醒均成功显示 |
| AlarmManager | ✅ | 一次性提醒写入 AlarmManager，到点触发；触发后自动将一次性提醒置为关闭 |
| 每周循环提醒 | ✅ | 设置 15:13 的每周提醒，15:13 准时通知；触发后自动重排下一次为次日 15:13（所选星期含每天） |
| 重启恢复 | ✅ | 模拟器重启后 `ReminderBootReceiver` 自动恢复提醒，AlarmManager 重新出现次日 15:13 的闹钟 |
| 通知权限 | ✅ | Android 13+ `POST_NOTIFICATIONS` 授权；未授权时页面给出引导 |
| 通知点击进入 | ✅ | 冷启动 / 已在运行时通过 `open_view=reminders` 打开提醒页 |
| 文件选择器 | ✅ | WebView `onShowFileChooser` 可打开系统 DocumentsUI，选择 DOCX/PDF 并上传 |
| 备份下载 | ✅ | 原生 MediaStore 保存到 `Download/TiHai/`；API 29+ 无需存储权限 |
| 备份导入 | ✅ | 原生选择 JSON → 对比预览 → 确认前自动备份当前数据 → 导入并刷新；实测 2 题库 / 4 题 |
| 同步预留 | ✅ | `sync_meta`（device_id/schema_version/sync_mode/last_sync_at）+ `sync_links`；`GET /api/sync/status` 在 release 包中返回 device_id 与计数；导入时清理旧映射但保留设备 ID |
| 数据持久化 | ✅ | 强制停止、重装后题库和 SQLite 数据仍在 |
| 返回键 | ✅ | 提醒页 → 练习页；练习页 → 退出；答题页会交给页面处理 |
| 数据库位置 | ✅ | `files/tihai-data/quiz.db`，不依赖外部存储 |
| 启动图/图标 | ✅ | 已生成“题”字品牌图标；release 包已使用 |
| 精确提醒 | ✅ | 提醒页在未授予精确闹钟时显示“开启精确提醒”；授予后按钮隐藏；`dumpsys alarm` 显示 `window=0 exactAllowReason=permission` |

## 4. 过程中解决的关键问题

1. **PyMuPDF 没有 Android wheel**
   - 原桌面版 PDF 解析依赖走不通；
   - 采用 `pdfminer.six` 作为 Android 端 PDF 提取器，同时保留 pypdf 作为最后回退；
   - 实测 PyMuPDF 生成的示例 PDF 也能正确提取中文。

2. **Pydantic v2 需要 Android 原生 pydantic-core**
   - 使用 FastAPI 0.115.12 + Pydantic 1.10.24，全部为纯 Python 依赖，避免 Rust 编译；
   - 桌面使用同一组合跑通全部 API 和上传/解析。

3. **Android 内 Python 路径与只读目录**
   - 数据库重定向到 `HOME/tihai-data`，静态资源与 Python 源码一起打包；
   - 通过 `TIHAI_DATA_DIR` / `TIHAI_STATIC_DIR` / `QUIZ_DB_PATH` 环境变量配置。

4. **WebView 下载备份**
   - 浏览器 `<a download>` 在 WebView 内不可靠；
   - 使用 JS bridge 把 JSON 以 Base64 交给原生 MediaStore，保存到 `Download/TiHai/`。

5. **提醒调度**
   - 原生 SharedPreferences 保存提醒 JSON；JS bridge 读写；
   - AlarmManager + BroadcastReceiver + 开机恢复 Receiver；
   - 一次性提醒触发后自动禁用。

## 5. 发布 APK

```text
F:\东南亚国别\release\TiHai-Android-v1.0.0.apk
```

- 包名：`com.guipu1111.tihai`
- 版本：`1.0.0`（versionCode 2）
- 签名：发布密钥（`F:\tihai-toolchain\keystore\tihai-release.jks`，**不要提交到仓库/不要丢失**）
- 安装：直接传到 Android 手机安装；允许“安装未知应用”
- 首次打开会请求通知权限；提醒页也可以再次申请
- 可先把自己的网页版 JSON 备份导入手机，或直接上传 DOCX/PDF/JSON 题库
- 保留旧验证版：`release/TiHai-Android-0.1.0-validation.apk`（debug 签名，仅供技术验证对比）

## 6. 当前边界与正式版待办

**本次 release 已验证的边界：**

- 仅 Android；iOS 不在方案 A 范围；
- 旧版 `.doc` 仍需另存为 `.docx`（与 Linux/macOS 网页版一致）；
- 精确闹钟未单独授权时，系统可能将提醒延迟几十秒（实测窗口约 34 秒）；提醒页可引导开启；
- 未用真实 DeepSeek Key 在手机上实调 AI（后端与桌面版相同，接口/证书路径待真机补测）；
- 当前 release 已验证于 Android 15 模拟器（含每周循环、重启恢复、精确闹钟、完整导入导出），尚未在实体手机完成真机验收。

**正式版前要做：**

1. 真机测试（不同品牌/系统版本的提醒、文件选择、下载、返回键、输入法）
2. 补测：AI 真实调用、扫描版 PDF、不同品牌真机的精确闹钟与省电策略
3. Android 源码/说明整合进仓库与 README；APK 放 GitHub Releases（或仓库 `docs/android/`）
4. 第二阶段手机↔电脑同步实现（当前已完成数据结构预留，见 `SYNC.md`）

## 7. 代码位置

```text
F:\东南亚国别\android\                    Android 工程（当前未提交进网页版 Git 仓库）
F:\东南亚国别\android\README.md            构建与架构说明
F:\东南亚国别\android\VALIDATION.md        本文件
F:\东南亚国别\quiz_app\SYNC.md             同步数据结构与第二阶段设计
F:\东南亚国别\android\app\src\main\python\ 内嵌后端（app.py / parser.py / server.py / static）
F:\东南亚国别\android\app\src\main\java\com\guipu1111\tihai\
F:\东南亚国别\release\TiHai-Android-v1.0.0.apk
F:\tihai-toolchain\                        本地 JDK / Android SDK / Gradle / 测试环境（不交付）
```
