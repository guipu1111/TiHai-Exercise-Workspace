# TiHai Android（方案 A）

Android 独立版把现有网页版“整套搬进手机”：

- **UI**：以网页版 `static/` 为起点，v1.1.0 重构为移动优先的纸色/墨蓝界面：4 个底栏入口（刷题 / 错题 / 进度 / 我的）、首屏今日练习、底部固定答题栏和底部 sheet 交互。
- **后端**：现有 FastAPI + SQLite + 题库解析，通过 **Chaquopy** 内嵌 Python 3.12 在手机内运行。
- **本地服务**：App 启动时在 `127.0.0.1:8766` 启动 uvicorn，WebView 加载本地页面；不需要电脑/服务器。
- **提醒**：原生 `AlarmManager` + `BroadcastReceiver` + 通知渠道；可配置类型、文字、时间、重复/仅一次、开关、编辑、删除、测试。
- **数据**：手机本地 SQLite（`files/tihai-data/quiz.db`）；支持导入网页版导出的 JSON；导出保存到手机 `Download/TiHai/`。

## 版本与兼容性

| 项 | 值 |
|---|---|
| 版本 | 1.1.0（versionCode 3） |
| 包名 | `com.guipu1111.tihai` |
| 最低 Android | 7.0（API 24） |
| targetSdk | 34 |
| ABI | arm64-v8a + x86_64（含模拟器） |
| Python | 3.12（Chaquopy 16.0.0） |
| 主要 Python 包 | fastapi 0.115.12, pydantic 1.10.24, uvicorn 0.34.3, python-docx 1.1.2, pdfminer.six 20260107, pypdf 5.6.0, httpx 0.28.1 |
| 构建 | AGP 8.8.0, Gradle 8.10.2, JDK 17, compileSdk 35 |

## 构建

前置：

- JDK 17
- Android SDK（platform 35 + build-tools 35.0.0）
- Python 3.12（构建机可用；Chaquopy 会用它打包）
- Gradle 8.10.2（或使用生成好的 Gradle wrapper）

准备 `local.properties`：

```properties
sdk.dir=C:/path/to/android-sdk
```

（也可以使用 `ANDROID_HOME` 环境变量。）

首次构建前可复制 `keystore.properties.example` 为 `keystore.properties`，填写自己的发布签名：

```properties
storeFile=C:/path/to/your-release.jks
storePassword=...
keyAlias=...
keyPassword=...
```

不提供 `keystore.properties` 时，`assembleRelease` 会生成未签名 APK；日常调试用 `assembleDebug` 即可。

如果 Chaquopy 找不到构建机上的 Python 3.12，可以设置：

```powershell
$env:TIHAI_BUILD_PYTHON = "C:/Python/Python312/python.exe"
```

构建：

```powershell
./gradlew.bat :app:assembleDebug
# 或
./gradlew.bat :app:assembleRelease
```

产物：

```text
app/build/outputs/apk/debug/app-debug.apk
app/build/outputs/apk/release/app-release.apk
```

> Windows 路径包含中文时，Gradle 可能需要在 `gradle.properties` 中保留 `android.overridePathCheck=true`。本项目已保留；如在纯英文路径构建可移除。

## 运行/调试

- Android 15 模拟器或真机。
- 安装 debug/release APK 后启动；App 会先启动内嵌 Python，再加载本地 UI。
- 首次打开不请求通知权限；进入「学习提醒」后，用户点「开启通知权限」时才请求（Android 13+）。
- 调试 WebView 可在 `chrome://inspect` 中查看（debug 构建已开启 WebView debugging）。
- 日志标签：`TiHaiSpike`、`TiHaiReminders`、`python.stdout`、`python.stderr`。

## 关键实现

| 文件 | 作用 |
|---|---|
| `MainActivity.java` | WebView 壳、启动 Python、本地服务等待、文件选择器、JS bridge、返回键、通知权限 |
| `server.py` | 把现有 `app.py` 启动到 `127.0.0.1:8766`，设置 Android 数据/静态目录，提供 `/health`、`/spike` |
| `app.py` | 现有 FastAPI 后端（路径改为可配置，追加 `/api/sync/status` 与同步预留表） |
| `parser.py` | Android 解析：PyMuPDF → pdfminer.six → pypdf；`.doc` 不支持（需转 `.docx`） |
| `static/` | v1.1.0 移动端界面；`v2.css` / `v2.js` 覆盖层负责 4-tab、底部 sheet、安全区与触控/字号体系 |
| `ReminderScheduler.java` | 读写提醒、AlarmManager 调度、下一次触发计算、一次性提醒关闭 |
| `ReminderReceiver.java` | 到点通知、通知点击打开提醒页、重新调度 |
| `ReminderBootReceiver.java` | 重启/更新后恢复提醒 |

## 与网页版的差异

- UI 在 v1.1.0 重做为移动端界面（4-tab、底部 sheet、纸色/墨蓝主题）；网页版桌面布局不变。
- 移动端没有键盘快捷键提示；其余练习、考试、错题、收藏、搜索、笔记、统计、打卡、AI、数据导入导出一致。
- `.doc` 旧格式在 Android 无法调用 Word COM，会提示转换为 `.docx`；`.docx`、`.pdf`、`.json`、`.txt`、`.md` 可用。
- 提醒为 Android 系统通知；网页版原有“浏览器提醒”仍在（仅在页面打开时生效）。
- 手机与电脑是两份独立数据；同步为第二阶段，见仓库根目录 `SYNC.md`。

## 已知限制

- 仅 Android；不含 iOS。
- 精确提醒需系统允许“闹钟和提醒”；未允许时系统可能延迟几十秒。提醒页会在未授权时显示“开启精确提醒”。
- 通知/提醒为本地调度；App 被强行停止后，部分系统可能不会继续触发，重新打开后会恢复。
- 扫描版 PDF 不做 OCR；需要文字版 PDF 或 JSON/DOCX。
- 目前验证环境为 Android 15 模拟器；不同品牌真机的省电策略、文件选择器、通知权限仍建议实测。
- AI 老师需联网和用户自己的 DeepSeek Key；Key 只存 App 的 WebView 本地存储，不写入数据库或备份。

## 验证记录

详见 `VALIDATION.md`（v1.0.0 技术验证）与 [`docs/android/v1.1.0/README.md`](../docs/android/v1.1.0/README.md)（v1.1.0 改版说明、前后指标、截图与验收）；同步设计见仓库根目录 `SYNC.md`。
