# Altare · 在线知音试用

适用 Ubuntu 24.04 x86_64。保留沙盒原启动命令和 SSH 配置。仅在沙盒内的 Linux 终端执行。上传 zhiyin.tar.gz 到 /root，首次运行需要联网访问 GitHub 和 Hugging Face，预留 1.5 GB 可用磁盘。压缩包内有私人 LoRA，请勿上传到 Pages 或公开仓库。

```bash
cd /root
tar xzf zhiyin.tar.gz
cd zhiyin
PORT=8787 bash start.sh
```

等到 PianoLM ready，再在另一终端测试。

```bash
curl http://127.0.0.1:8787/health
curl http://127.0.0.1:8787/api/tutor/qwen -H 'Origin: https://secularize1.github.io' -H 'Content-Type: application/json' -d '{"q":"三连音怎么练？"}'
```

确认后按 Ctrl+C 结束前台进程。后台启动用以下命令。沙盒重启后需要再运行，原启动脚本不要改。

```bash
cd /root/zhiyin
PORT=8787 nohup bash start.sh >server.log 2>&1 </dev/null &
echo $! >server.pid
tail -f server.log
```

网络面板单独创建 HTTP 服务，目标为容器的 8787 端口，外部需提供 HTTPS。如平台要求使用分配的端口，将上述所有 8787 换成分配值。不要公开 18081。现有 SSH 域名保留。若平台只提供 TCP 或 A 记录，需要另外配置 HTTPS 反向代理。先验证 https://你的新域名/health。

默认只允许 https://secularize1.github.io 网页发起问答，前端域名不同时在启动命令中同时指定 SITE_ORIGIN。来源检查不等于身份认证。同一基座按资源允许一路或两路生成，含等待合计最多四条请求，全局每分钟最多 10 次。仅作试用，模型可能答错。

在仓库根目录运行 `QWEN_API_ORIGIN=https://api.example.com python3 tools/configure-qwen.py`，将示例地址换成实际 HTTPS 地址，不带路径。提交 index.html 并发布到 main。临时隧道地址变化时同步更新。运行 `QWEN_API_ORIGIN='' python3 tools/configure-qwen.py` 并重新发布可以关闭静态站在线问答。此配置公开，勿填密钥。

## 升级独立对话

在 /root/zhiyin 中将新版 api.py 下载为 update.py，执行 `python3 update.py --upgrade`。脚本备份旧 api.py，仅重启当前目录中的 Python 模型接口，保留权重和隧道。默认监听 8787，固定 8192 token，单次最多输出 2048 token。时间较长的提问可能受隧道超时影响。历史在客户端内存中，服务端用模型分词器计算包含模板的长度并按完整轮次裁剪。仅保留最近 100 轮。网页通过 /health 的 stream 和 context 字段识别新版接口。新接口使用逐行 JSON 传输，兼容旧版单轮请求。

## 运行维护

- API v9 按 CPU affinity 与 cgroup v2 配额选择线程（分数配额向上取整，默认最多 4 线程），不明配额时保守使用 1 线程。可以用 `PIANO_THREADS`（解码）和 `PIANO_BATCH_THREADS`（提示处理）分别指定 1–8；应在实际配额下测速，而非盲目增加线程。8K 窗口包含历史、模板、问题和回复。思考默认关闭，打开后思考预算 256 tokens。每次请求独立选择 LoRA 权重 1 或 0，不修改其他人的默认模型。
- `curl http://127.0.0.1:8787/health` 的 stats 提供当前模型驻留内存、队列、累计流式完成数和最近一次流式耗时、首字时间及生成速度。服务重启后计数清零。输出阶段的即时速度按文本片段估算，最终速度使用 llama.cpp 的 token 计数。同一基座按资源允许一路或两路生成，含等待合计最多四条请求，最多等 180 秒。
- 模型进程意外退出时，接口进程会重新拉起模型。五分钟内最多启动四次。容器整体重启后，需要在沙盒内部执行 `python3 /root/zhiyin/api.py --resume`，可放进支持沙盒内命令的启动任务。重复执行不会重启健康的实例。请保留面板原有的 ./.sandbox/start.sh。
- 如果沙盒启动时会运行交互式 Bash，可选择在沙盒的 ~/.bashrc 末尾加一行 `[ ! -f /root/zhiyin/api.py ] || python3 /root/zhiyin/api.py --resume`，取消时删除此行。它只在交互式 Bash 初始化时生效。升级命令不会代改 shell 配置。
- 固定地址需要自己的 Cloudflare 域名。创建远程管理的命名隧道，发布主机名，目标为 http://127.0.0.1:8787。将该隧道令牌单独保存在服务器 /root/zhiyin/tunnel.token，运行 `chmod 600 /root/zhiyin/tunnel.token`。安装支持 --token-file 的 cloudflared 到 /root/cloudflared，再运行 --resume。用新域名的 /health 核验，按上面的配置方法发布前端。没有令牌文件时 --resume 不会操作隧道。临时隧道无法保证重启后继续使用原域名。切勿提交令牌、模型或服务日志。


## 第二阶段：多模型后端（API v2）

仍使用原端口 8787、原 /api/tutor/qwen、原 Cloudflare 隧道和 SITE_ORIGIN。llama-server b13758 仍绑定 127.0.0.1:18081，不能对公网开放。保留现有 base.gguf 和私有 piano.gguf，不合并或重新训练 LoRA。

| variant | 模型 | 文件 | 字节数 |
|---|---|---|---:|
| piano | PianoLM LoRA | base.gguf + 私有 piano.gguf | 原文件 |
| base | Qwen3-0.6B | base.gguf (Q8_0) | 639446688 |
| gemma4 | Gemma 4 E2B IT | gemma-4-E2B-it-Q4_0.gguf | 2841481184 |
| qwen35 | Qwen3.5-4B | Qwen3.5-4B-Q4_K_M.gguf | 3032091584 |

新模型都使用 llama.cpp 官方转换库的固定修订版及对应 LFS SHA-256（常量写入 api.py）。只下载文本模型权重，不下载图像投影器或 MTP 权重。新权重总计约 5.87 GB；建议预留至少 7 GB 额外磁盘空间。实际运行内存、8K 长对话速度与 Altare 配额有关，需要在机器上实测。

### 更新步骤

将新版 api.py 作为 update.py 上传到现有 /root/zhiyin 安装目录。为避免首次在线对话等待几 GB 下载，可在旧服务仍运行时先下载并校验两个模型（也可以跳过，首次选择时自动下载）。

```bash
cd /root/zhiyin
python3 update.py --prepare-models gemma4 qwen35
PORT=8787 python3 update.py --upgrade
```

升级只替换 Python 接口脚本，保留原权重、Cloudflare 隧道和私有 LoRA。先生成带时间戳的 api.py.backup-*，再停止本目录里的旧接口进程。新版 /health 返回 apiVersion: 12，并完成一次既有 PianoLM 的短生成才确认升级。若启动或短生成失败则还原并尝试重启旧接口。脚本不会升级 llama.cpp 二进制、重置数据或重建隧道。

```bash
curl http://127.0.0.1:8787/health
curl -N http://127.0.0.1:8787/api/tutor/qwen   -H 'Origin: https://secularize1.github.io' -H 'Content-Type: application/json'   -d '{"variant":"gemma4","stream":true,"messages":[{"role":"user","content":"如何练习三连音？"}]}'
```

将 variant 改为 qwen35 即测试另一模型。旧网页和旧单轮 {"q":"..."} 请求仍兼容；新版网页通过 /health.models 自动启用已准备的 Gemma 4 E2B 和 Qwen3.5-4B，可用模型不显示后端内部驻留状态；未准备好的模型不允许从网页发起推理。旧版服务仍可使用原两款模型。

### 状态、排队与故障处理

- 同时只驻留一个 llama-server。PianoLM 和 Qwen3 原版共享基座（每次请求单独设置适配器权重）；切换到其他模型前终止并等待旧进程释放资源。API v10 按 cgroup 可用内存决定闲置释放：至少 1 GiB 余量时保留 900 秒，低于 256 MiB 时空闲 30 秒释放，其他或未知时保持 300 秒。设置 PIANO_IDLE_SECONDS 可覆盖（0 禁用闲置卸载）。
- 下载使用固定 URL、文件长度和 SHA-256，校验通过后才原子地替换目标文件。校验失败/下载中断不会覆盖现用权重；清理临时 .part 文件。Gemma 启动失败时，优先尝试原先驻留的模型，再回退 PianoLM；响应明确标注 requested/model/fallback，不能把回退回复标记成所选模型。旧版 piano/base 请求不跨模型回退。
- 8K 窗口（8192 token）包含系统提示、对话模板、历史及最多 2048 token 回复。逐模型计算真实 tokenizer 长度；只裁剪完整旧轮次，当前问题过长则返回 context 错误。
- 同一基座按资源分配 1 或 2 路连续批处理，每路仍为 8192 token。含等待合计最多四条请求、最多等待 180 秒、全局每分钟 10 次。流式输出仍是 NDJSON；新增下载/校验/加载、排队、实际模型和心跳事件。未流式请求仍只允许空闲时执行。
- 跨基座切换等待现有生成完成。队首等待切换时允许同基座请求优先补位一次。/health.stats 中 slots、active、waiting 分别表示容量、占用（含加载）和等待数。只有 CPU 配额至少 4 核且明确内存上限至少 8 GiB 时自动开启 2 槽；其他情况使用单槽。可用 `PIANO_SLOTS=1` 或 `2` 覆盖，修改后需重新启动网关。单槽启动 llama-server 的总上下文为 8192 而非 16384。
- Qwen3.5 加载失败或资源紧张时，该次请求改用原版 Qwen3-0.6B。接收请求时检查 cgroup v2，估计可用内存低于冷启动 4000 MiB 或已加载 320 MiB、CPU 配额不足一核，或 CPU some avg10 达 35% 时回退。无法读取的指标跳过。Qwen3.5 完成至少 32 token 且实测解码低于 2 token/s 时，接下来 30 秒的新请求也回退。已开始输出的请求不换模型。
- /health.models 报告模型 ID、上下文、缓存与驻留状态（cached 仅表示文件存在且长度相符，不代表已校验）。/health.stats 报告当前驻留模型及其 RSS（MiB，不是 GPU 显存）、排队、已服务数、切换/回退次数和分模型耗时、首字、tokens/s。进程重启清零。
- PIANO_LOAD_SECONDS 默认 180，PIANO_DOWNLOAD_SECONDS 默认 1800。若整个容器因 OOM 被平台终止，进程级回退无法运行；应检查沙盒内存配额和日志。来源限制不是认证，仍仅用于受控试用。首次下载时间也可能超过旧网页的超时，推荐提前 prepare-models。
- 本地测试：在仓库根目录运行 `python3 tests/altare-multimodel.py`。测试使用模拟 llama-server 的独立进程及本地 HTTP，验证下载校验、模型切换、进程释放、失败回退、8K 裁剪、队列与旧协议；不代表两份真实 GGUF 已在 Altare 上完成推理。

## 在线对话的联网搜索

网站默认关闭搜索。开启后，网页只提交原对话及 `search: true` 和服务商名称。模型通过 llama.cpp 原生函数调用生成 `web_search` 的参数，网关校验后仅向固定搜索服务发送关键词。结果通过匹配调用 ID 的 `tool` 消息返回模型。每轮最多一次外部搜索，至多三条短摘录，不抓取结果链接。调用失败不会伪造检索结果。

后续追问可将此前的工具调用和结果作为单独的 `searchHistory` 回放，回放不会联网。历史和工具记录在 8K 窗口中按整轮裁剪。仅在开启浏览器保存时持久保存对话、检索词、来源和摘录。旧记录缺少调用 ID 的只保留显示。

- `/health` 返回 `searchTool: true` 才启用按钮。旧版服务仍可正常聊天，网页不会把检索内容拼接到用户消息。
- 新接口默认由服务器查维基百科，健康检查显示 `"search":"wiki"`。在 Altare 终端执行下面的命令，升级会重启模型服务，请等正在生成的任务完成后操作。

```bash
cd /root/zhiyin &&
curl -fLsS https://raw.githubusercontent.com/secularize1/pianopath/main/deploy/altare/api.py -o update.py &&
python3 update.py --upgrade &&
curl -fsS http://127.0.0.1:8787/health
```

- 如需一般网页和近期资讯，请先开通 Brave Search Web Search API，确认套餐支持模型检索并设置用量上限。公开网站共用额度，来源检查不能防止额度被滥用。先在可信的 Bash 终端执行以下命令，再执行上面的升级命令。密钥仅保存在服务器，不要粘贴到 GitHub、聊天或网页代码中。

```bash
cd /root/zhiyin &&
(umask 077; read -rsp 'Brave Search API key: ' key && test -n "$key" && printf '%s\n' "$key" >brave.key && chmod 600 brave.key)
```

健康检查显示 `"search":"brave"` 后，重新打开聊天面板确认联网搜索开启后显示 Brave Search。移走 brave.key 并再次升级即可恢复百科检索。

## API v9：性能优化及验证

- 普通对话只在系统提示中加入按时区计算的稳定日期，不再每秒变化；明确询问当前时间时仍提供精确时钟。默认允许 llama.cpp 前缀 KV 复用；带 seed 的比较请求仍禁用缓存以保持比较条件。历史未超预算时只做一次模板渲染和分词，否则仍按整轮裁剪。模型切换、适配器变化、历史裁剪及跨日期等仍可能减少缓存命中。
- `/health.stats.models.<id>` 以及流式完成事件的 `performance` 分别记录 `prepareSeconds`、`promptSeconds`、`promptTokensEvaluated`、`cachedPromptTokens`、`promptTokensPerSecond`、`decodeSeconds`、`decodedTokens`、`decodeTokensPerSecond`、`firstModelSeconds`、`reasoningWaitSeconds`、`searchPlanSeconds`、`searchLookupSeconds` 和 `totalSeconds`。其中思考等待仅表示观察到隐藏推理与可见正文之间的时间差，不回传隐藏内容；原生计时缺项返回 null，不把端到端均速冒充解码速度。
- 保留四款模型、权重、8K 上下文、单次 2048 token 输出和既有隧道。KV 量化、LoRA 合并和更低精度权重尚未经真实模型验证，不自动改变模型权重或量化格式。
- 升级后执行 `curl -fsS http://127.0.0.1:8787/health`，检查 API v9、slots、threads、batchThreads。使用同一模型、同一短问题，在关闭思考和联网时分别测冷启动、热启动和带历史的后续请求；对比缓存命中、预填充与解码速率。并发能力应单独测量，不把两路请求的总吞吐量视为单路生成速率。

## API v10：内存预算与暖驻留

- llama.cpp b13758 的额外 RAM prompt cache（`--cache-ram`）与活动槽内的 8K KV 不同。V10 根据有限 cgroup v2 内存、当前用量、可回收 inactive_file、权重与 LoRA 文件大小、槽数和保守的 KV/运行时预留，分配至多剩余估计空间的一半给额外缓存，默认最高 2048 MiB。识别不到有限配额时保守上限 256 MiB；紧张时可为 0，仍保留活动槽的上下文和前缀复用。不再采用不考虑小沙盒实际配额的默认 8192 MiB 缓存上限。
- `PIANO_CACHE_RAM_MIB=0..8192` 可设缓存上限，自动预算仍不会突破估计可用空间。该估计不是保证；应通过实际 RAM 和长会话时的缓存命中进行校准，不将 cgroup 文件缓存与模型 RSS 重复相加。
- 空闲且有足够 RAM 时让已加载模型保留 15 分钟，减少重载；内存紧张时尽快释放；有排队或生成中的请求时不会执行闲置卸载。显式 `PIANO_IDLE_SECONDS` 仍优先。所有模型保持单驻留基座，不增加并发 CPU 争用。
- `/health.stats.cacheRamMiB` 是当前 worker 的额外缓存配置上限，不是已占用量；`idleSeconds` 是当前空闲释放阈值。无需公开内存配额或宿主机细节，仍用 RSS 和已有 native timing 判断效果。

## API v11：及时回收中断请求的算力

- 下游 NDJSON 在连续两秒无有效事件时发送心跳；正常流式输出期间不额外刷心跳。请求一进入队列即开始监控断开。取消后不再开启新模型加载或继续重复分词。
- llama.cpp b13758 流式请求启用每秒 SSE 注释心跳，即使上游仍在预填充、没有可见 token，也能检查下游取消并关闭该上游连接，释放对应推理槽。正常生成仍按原生事件流式转发，既不截短输出，也不暴露隐藏思考内容。
- 本地 TCP reset 回归测试模拟用户在首个 token 前停止、上游持续静默预填充 12 秒。验证网关在限定时间内取消上游、释放槽，且后续正常请求成功；真实 ngrok 连接的断开传播时间取决于代理，尚需在线验证。非流式联网规划及外部搜索请求仍受其自身超时限制。

## API v12：兼容批处理及取消搜索

- 相同基座、不同 LoRA 配置（PianoLM 与 Qwen3 原版）不能合并为同一个 llama.cpp batch。双槽时仅允许真正兼容的配置并行；另一配置有界等待，仍复用同一个驻留基座，不重新加载。单槽的行为不变。
- 搜索规划的模板、分词、模型调用与外部查询之间检查取消状态。已经结束的规划如果其客户端中途断开，不再发起外部查询；不把仍在进行的非流式请求误报为已即时取消。
