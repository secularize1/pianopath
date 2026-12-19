# PianoPath 1.43.0 — 产品健康检查

| 维度 | 当前状态 | 证据 |
|---|---|---|
| 课程完整度 | 12 周 / 48 次 / 336 步 / 每次 60 分钟；另有 5 个长期阶段训练 | `tests/content-audit.js` / Playwright |
| 国内资源 | 48 节课均有国内或官方来源，主路径无 YouTube；资源库只展示经筛选的国内作者与官方教材框架，外部链接由用户自行打开 | `tests/content-audit.js` |
| 电脑键盘 | 白键 `Z–/` 后接 `N1–N6`，黑键 `A S · F G H · K L · ; ' Enter`；教程内提供可试听电脑键示意图，明确 `D/J` 空位与 7–9 不参与黑键；屏幕黑键 2/3 几何逐一验证 | `tests/e2e-smoke.js` / Playwright |
| 首次引导 | 三步选择；首次自由弹进入引导式键位教程；首页单一主入口可恢复中断练习 | Playwright |
| 掌握门槛 | 2/3 通过才完成课程并解锁下一课；题目随当前环节变化；答错显示纠正点，可只重练错题，错题能力进入档案 | Playwright / `tests/e2e-smoke.js` |
| 自由弹演奏 | 三角钢琴按力度层对齐起音，分音区控制松键衰减。保留调频电钢琴、32 声部管理、多指滑奏与和弦识别。浏览器测试抽查采样起音和 96 次连续触键，实际设备的听感与输出延迟仍需实测 | `tests/audio-smoke.js` |
| 延音踏板 | 按住临时延音，轻点锁定。支持松键后短时补踩。锁定时点 ↻ 或按空格释放旧余音，保留仍按住的琴键。失焦时清理踏板与按键状态 | `tests/audio-smoke.js` / `app.js` |
| 节奏与节拍 | 课内和自由弹节拍器用音频时钟安排节拍，调速保留拍内进度。节奏曲目根据时值和曲速控制音长，支持整拍起第二轮、空格暂停与继续、切至后台自动暂停 | `tests/e2e-smoke.js` / `app.js` |
| 音乐练习 | 12 首短曲（8 首公共领域 + 4 首流行练习片段）；48 个课程跟弹片段直接对应当前主课；双八度触屏 + 两排电脑辅助键位；自由弹 C1–D7；40–208 BPM 节拍器；Salamander Grand Piano V3（Yamaha C5，A0–C8，30 个音区 × 5 个力度层）与力度感知合成兜底 | Playwright / `tests/audio-smoke.js` |
| 路线精准度 | 48 节课均从当周理论和当天计划生成 7 个专属训练段落；首页主卡与课内首屏显示本课过关标准；掌握检查包含本课标准；48 个跟弹片段全部限制在可弹音域内 | Playwright / `tests/runtime-audit.js` / `tests/content-audit.js` |
| 学习反馈 | 今日主课/掌握路径、每日目标完成反馈、四项能力与错题弱项、本周/上周分钟对比、出勤与薄弱项行动、热力图、首页直达间隔复习、错题焦点进入复习会话、跟弹与自由弹历史；刷新后保留中断练习 | Playwright / app state |
| 到期复习 | 曲目、阶段训练和重新排课前的课程均可进入复习，保存后恢复先前中断的练习 | `tests/review-smoke.js` |
| 录音复盘 | 60 秒课内录音、按练习类型生成任务说明、本机 IndexedDB、声音体检、两遍对比、回放/下载/删除；权限拒绝与单文件降级；音频不上传，跨设备只显示“原设备录音” | `tests/recording-smoke.js` |
| 账户系统 | 注册、登录、同步、退出、删除账户与云端进度 | API / UI integration |
| 跨设备同步 | SQLite + revision 冲突检测 | API integration |
| 离线能力 | 断网刷新可进入首页、隐私页和条款页。PWA 从 1.42.0 升级至 1.43.0 时复用已有钢琴采样，只补齐缺失文件。单文件版内含 150 个采样 | `tests/offline-smoke.js` / `sw.js` / standalone build |
| 响应式 | 桌面 / 手机 / 横屏平板无横向溢出 | Playwright |
| 无障碍 | Keyboard modal regression, DOM audit, named controls | Playwright / `tests/dom-audit.js` |
| 安全性 | PBKDF2、HttpOnly Cookie、私有 DB、CSP | `server.py` |
| 危险操作 | 应用内确认、焦点锁定、Esc/取消与持久化清除验证 | Playwright |
| 隐私与条款 | 独立法律页面、注册强制同意、版本与时间记录、单文件离线说明 | DOM / API / Playwright |
| 练习排期 | 可选 7 个练习日；首页按真实星期/日期推进；API 计划生成、旧备份兼容与手机触控尺寸均有覆盖 | Playwright / API / import |
| 日程提醒 | 设定开始时间；生成 12 周 48 个 ICS 日历事件；支持系统日历导入 | Playwright / API / download |
| 线上部署 | GitHub Pages 自动构建与部署 | GitHub Actions |

## 仍需商业级建设

- 正式云端 API 部署、正式域名、监控与备份策略
- 支付/订阅、退款流程、隐私政策与服务条款
- 教师/家长控制台、真人批改和内容审核工作流
- 更大曲库、版权授权与专业钢琴教师审校
- 产品分析、崩溃监控、A/B 测试与留存实验
- 无障碍专项审计与多浏览器/真机矩阵
