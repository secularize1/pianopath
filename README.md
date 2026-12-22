# 琴阶 PianoPath

[知音 PianoLM V4 · 本地课程学习对照实验](training/pianolm_v4/README.md)

[2.2.1 · 在本机训练知音钢琴问答模型](training/tutor/README.md)

[2.1 知音 Lite · 试弹、模型部署与微调实验](LITE.md)

> 每周 4 小时的钢琴学习工作台：具体练习日排期、逐分钟任务、国内教学资源、学习路径、打卡记录和轻量音乐游戏。

[![HTML](https://img.shields.io/badge/HTML-5-e34f26?logo=html5&logoColor=white)](https://developer.mozilla.org/zh-CN/docs/Web/HTML)
[![CSS](https://img.shields.io/badge/CSS-3-1572b6?logo=css3&logoColor=white)](https://developer.mozilla.org/zh-CN/docs/Web/CSS)
[![JavaScript](https://img.shields.io/badge/JavaScript-ES2020-f7df1e?logo=javascript&logoColor=111)](https://developer.mozilla.org/zh-CN/docs/Web/JavaScript)
[![Python](https://img.shields.io/badge/Python-3.10+-3776ab?logo=python&logoColor=white)](https://www.python.org/)

## 产品概览

- **学习路径**：12 周、48 次、每次 60 分钟；每课拆成 7 段逐分钟任务。
- **长期路线**：0–3 个月、3–12 个月、1–3 年、3–6 年、6–8 年。
- **国内优先**：默认只显示 B 站公开课与官方教材/考纲，主学习路径不依赖海外视频。
- **交互练习**：双八度节奏钢琴、与当前课程同步的跟弹、音名找键小游戏、逐段计时、音频节拍、暂停、完成打卡。
- **录音复盘**：课内主动录音、60 秒上限、本机声音体检、回放/下载/删除；音频只进 IndexedDB，不上传服务器。
- **学习反馈**：连续天数、XP、课次完成率、热力图、六周柱状图、历史笔记。
- **个性化**：按每周总时长和练习天数自动重排单次任务。
- **PWA**：可安装到桌面、离线打开，带 Service Worker 缓存。
- **主题**：亮色与深色模式。

## 版本概况

### 2.3 · 问知音

打开顶部「问知音」，输入「C 大调指法」「D 大调 vi 级第二转位」「低音谱号第 2 间」「三连音」或「双手配合」。本地查在浏览器匹配 42 张知识卡、站内教学资源并按乐理规则计算，不调用模型，不上传问题。支持大调和三种常用小调音阶，C、G、D、A、E 大调一至两八度指法，大调调内三和弦与七和弦转位，无升降记号的谱表位置，以及指定拍号、BPM 和小节数的时长。超出范围时请拆成单个问题，结果不作医学诊断。

只有点击「联网查资料」才请求中文维基百科的搜索摘要和原文链接。百度和哔哩哔哩为另行打开的搜索入口。第三方服务可用性依所在网络而异。请勿输入隐私信息。GitHub Pages 和单文件版直接请求百科，本地 Python 版经本站接口请求。不保存查询记录，不需要 API 密钥。跟弹复盘保持原有独立逻辑。

- 静态接口为 `window.PianoTutor.lookup("D大调vi级第二转位")`。编辑 `knowledge.js` 的纯 JSON 数组可更新卡片。发布前执行 `npm run build:standalone`，并按发布版本更新离线缓存。
- 执行 `python server.py` 会同步卡片到 SQLite 的 tutor_cards 表。可向 `/api/tutor/lookup` 或 `/api/tutor/web` 发送 JSON POST，例如 `{"q":"三连音"}`。前者只检索知识卡，返回 cards。后者返回最多五条 pages，包含 title 和 excerpt。限 1 至 100 字。Pages 不托管 Python 接口。
- 自动检查可运行 `npm run check`、`npm run test:api`、`npm run test:offline`。启动本地服务后用 `npm run test:tutor` 检查界面。可用 CHROME_PATH 指定浏览器，TUTOR_URL 指定测试地址。

### 2.1 · 知音陪练

首页「选曲跟弹」可直接选 48 个课程片段。先听示范，再按亮键逐个弹，完成后看错音复盘，可以只练难点或换下一段。「知音陪练」会根据最近一次的音高准确率建议重练或换段，浏览器里的分类器负责挑选练法。跟弹记录单独保存，不推进主课。

桌面首页键盘覆盖 C3 到 C6，手机覆盖 C4 到 C5。湖面光点使用 Three.js，支持暂停、减少动态效果和无 WebGL 时的静态背景。




### 1.44.0 桌面自定义键位

自由弹奏中的「自定义键位」可为 26 个琴音重新分配电脑键。选中一个音后按下目标键，若该键已有用途会自动交换。设置保存在当前浏览器，可随时恢复默认。节奏练习、课程跟弹、琴键图示也会使用这套映射，手机继续使用屏幕琴键。

### 1.42.0 自由弹电子琴

打开首页的「自由弹电子琴」，选择三角钢琴或电钢琴。也可以双击仓库里的 `琴阶PianoPath.html` 离线演奏，内含全部 150 个钢琴采样。

- **试弹和弦**　同时按住 `Z`、`C`、`B`，屏幕显示 C 大三和弦。识别以当前按下的音为准，支持常见三和弦、七和弦及转位。
- **延音与力度**　按住空格模拟踏板，松开后收音。点「延音」可锁定，再点一次解除。按住 Shift 弹奏可加重力度。无压感触屏可通过落指位置控制强弱，靠近琴键前端更响。
- **滑奏和音域**　按住鼠标或手指横向划过琴键。用音域旁的 − 和 + 移动八度。切换音域、音色或离开窗口时会释放按键与延音，避免挂音。
- **声音**　三角钢琴优先加载当前音区，未就绪时使用邻近采样或合成音。电钢琴用调频合成。最多同时管理 32 个声部，优先让已松开的声音淡出。音量滑块只调节琴声，节拍器独立。
- **测试**　`npm run test:audio` 检查采样、实际音频信号、踏板收音、多指滑奏、输入取消、同音叠加和 96 次连续触键。测试需要 Playwright 和 Edge 或通过 `CHROME_PATH` 指定的 Chromium 浏览器。



## 测试

```bash
npm run check
npm run test:api
npm run test:e2e
npm run test:offline
npm run test:audio
npm run test:recording
npm run test:legal
npm run test:content
```

前端 E2E 需要 Playwright 与 Chromium；本项目在当前工作区使用内置 Playwright 与 Edge。`test:offline` 默认启动隔离的本地服务验证当前构建；设置 `PIANOPATH_OFFLINE_REMOTE=1` 时才检查线上 Service Worker 缓存。`test:audio` 在本地 HTTP 服务上验证 30 个音区、5 个力度层和 150 个 Salamander 采样文件，并确认弱、中、强触键与实际首音都走采样引擎。`test:recording` 使用模拟麦克风验证录音、IndexedDB、历史回放、删除、拒绝授权和单文件降级。

## 快速开始

### 本地静态版

```bash
python -m http.server 8787
```

浏览器访问 `http://127.0.0.1:8787`。

Windows 双击 `启动PianoPath.cmd` 也会启动后端模式。

### 后端模式

```bash
python server.py
```

服务器默认监听 `http://127.0.0.1:8787`，数据写入 `data/state.json`。**无需安装第三方依赖。**

### 直接离线

`琴阶PianoPath.html` 为单文件版本，双击即可使用；进度保存在浏览器 `localStorage`。

修改源码后重新生成：

```bash
python tools/build-standalone.py
```

本机字体优先使用 `Microsoft YaHei UI`，其次 `PingFang SC`；不加载远程字体。

跟弹练习与节奏钢琴不依赖外部设备；手机、平板和电脑均可直接操作。

## 个性化 API

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/health` | 服务状态 |
| GET | `/api/plan/default` | 默认计划 |
| POST | `/api/plan` | 根据每周时长/天数/阶段/风格生成计划 |
| GET / POST | `/api/state` | 读取/保存学习状态 |
| GET | `/api/curriculum` | 完整课程与资源数据 |
| POST | `/api/auth/register` | 注册并建立会话 |
| POST | `/api/auth/login` | 登录并建立会话 |
| GET | `/api/auth/me` | 当前账户状态 |
| POST | `/api/auth/logout` | 退出并清除会话 |
| POST | `/api/auth/delete` | 删除账户并级联清除云端进度 |
| GET / POST | `/api/sync` | 跨设备读取/写入进度，带 revision 冲突检测 |

示例：

```bash
curl -X POST http://127.0.0.1:8787/api/plan \
  -H "Content-Type: application/json" \
  -d '{"daysPerWeek":4,"sessionMinutes":60,"level":"zero","style":"classical","goal":"半年内完整弹一首小奏鸣曲"}'
```

## 资源策略

默认资源只包含国内可访问或官方来源。48 节课的主路径由 `tests/content-audit.js` 强制审计：每课必须有国内或官方来源，且不得混入 YouTube。

## 项目结构

```text
PianoPath/
├── index.html
├── styles.css
├── app.js
├── data.js
├── server.py
├── sw.js
├── manifest.webmanifest
├── assets/
│   ├── hero-piano.jpg
│   ├── icon.svg
│   ├── icon-192.png
│   ├── icon-512.png
│   ├── covers/
│   └── audio/piano/
└── data/pianopath.db
```



## 素材说明

封面图来自原平台公开页面或本地制作的品牌封面，仅用于资源导航。应用不包含受版权保护的曲谱；教材与考纲通过官方链接跳转。

虚拟钢琴使用 Alexander Holm 录制的 Salamander Grand Piano V3 五层力度采样，许可为 CC BY 3.0；来源、文件清单与修改说明见 `assets/audio/piano/README.md`。

## License

MIT
