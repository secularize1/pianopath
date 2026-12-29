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

默认只允许 https://secularize1.github.io 网页发起问答，前端域名不同时在启动命令中同时指定 SITE_ORIGIN。来源检查不等于身份认证。单路生成，最多另有三条流式请求等待，全局每分钟最多 10 次。仅作试用，模型可能答错。

在仓库根目录运行 `QWEN_API_ORIGIN=https://api.example.com python3 tools/configure-qwen.py`，将示例地址换成实际 HTTPS 地址，不带路径。提交 index.html 并发布到 main。临时隧道地址变化时同步更新。运行 `QWEN_API_ORIGIN='' python3 tools/configure-qwen.py` 并重新发布可以关闭静态站在线问答。此配置公开，勿填密钥。

## 升级独立对话

在 /root/zhiyin 中将新版 api.py 下载为 update.py，执行 `python3 update.py --upgrade`。脚本备份旧 api.py，仅重启当前目录中的 Python 模型接口，保留权重和隧道。默认监听 8787，固定 8192 token，单次最多输出 1024 token。时间较长的提问可能受隧道超时影响。历史在客户端内存中，服务端用模型分词器计算包含模板的长度并按完整轮次裁剪。仅保留最近 100 轮。网页通过 /health 的 stream 和 context 字段识别新版接口。新接口使用逐行 JSON 传输，兼容旧版单轮请求。

## 运行维护

- 默认单线程。要对比双线程，在升级或首次启动前设置 `export PIANO_THREADS=2`。服务端只接受 1 或 2。8K 窗口包含历史、模板、问题和回复。思考默认关闭，打开后思考预算 256 tokens。每次请求独立选择 LoRA 权重 1 或 0，不修改其他人的默认模型。
- `curl http://127.0.0.1:8787/health` 的 stats 提供当前模型驻留内存、队列、累计流式完成数和最近一次流式耗时、首字时间及生成速度。服务重启后计数清零。输出阶段的即时速度按文本片段估算，最终速度使用 llama.cpp 的 token 计数。单路生成，最多三条排队，最多等 180 秒。
- 模型进程意外退出时，接口进程会重新拉起模型。五分钟内最多启动四次。容器整体重启后，需要在沙盒内部执行 `python3 /root/zhiyin/api.py --resume`，可放进支持沙盒内命令的启动任务。重复执行不会重启健康的实例。请保留面板原有的 ./.sandbox/start.sh。
- 如果沙盒启动时会运行交互式 Bash，可选择在沙盒的 ~/.bashrc 末尾加一行 `[ ! -f /root/zhiyin/api.py ] || python3 /root/zhiyin/api.py --resume`，取消时删除此行。它只在交互式 Bash 初始化时生效。升级命令不会代改 shell 配置。
- 固定地址需要自己的 Cloudflare 域名。创建远程管理的命名隧道，发布主机名，目标为 http://127.0.0.1:8787。将该隧道令牌单独保存在服务器 /root/zhiyin/tunnel.token，运行 `chmod 600 /root/zhiyin/tunnel.token`。安装支持 --token-file 的 cloudflared 到 /root/cloudflared，再运行 --resume。用新域名的 /health 核验，按上面的配置方法发布前端。没有令牌文件时 --resume 不会操作隧道。临时隧道无法保证重启后继续使用原域名。切勿提交令牌、模型或服务日志。

### 同题对比

网页依次提交原版和 LoRA 两个请求，共用相同消息、思考设置及一枚随机种子，计入两次请求限额。支持此功能的 API 在 /health 中返回 seeded=true。旧版如果仅有 variants=true 也可比较，但不会固定种子。指定种子时关闭提示缓存，以减少请求顺序的影响。切换模型、运行环境或后端版本仍可能改变结果。耗时包含网络与排队时间。对比卡片不会自动加入聊天上下文，点「沿此回答继续」会创建一个分支。
