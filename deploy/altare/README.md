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

默认只允许 https://secularize1.github.io 网页发起问答，前端域名不同时在启动命令中同时指定 SITE_ORIGIN。来源检查不等于身份认证。单并发，全局每分钟最多 10 次。仅作试用，模型可能答错。422 表示回答过短、仅音符、重复或截断，不能检出所有事实错误。

在仓库根目录运行 `QWEN_API_ORIGIN=https://api.example.com python3 tools/configure-qwen.py`，将示例地址换成实际 HTTPS 地址，不带路径。提交 index.html 并发布到 main。临时隧道地址变化时同步更新。运行 `QWEN_API_ORIGIN='' python3 tools/configure-qwen.py` 并重新发布可以关闭静态站在线问答。此配置公开，勿填密钥。

## 升级独立对话

在 /root/zhiyin 中将新版 api.py 下载为 update.py，执行 `python3 update.py --upgrade`。脚本备份旧 api.py，仅重启当前目录中的 Python 模型接口，保留权重和隧道。默认监听 8787，固定 8192 token，单次最多输出 512 token。时间较长的提问可能受隧道超时影响。历史在客户端内存中，服务端用模型分词器计算包含模板的长度并按完整轮次裁剪。仅保留最近 100 轮。网页通过 /health 的 stream 和 context 字段识别新版接口。新接口使用逐行 JSON 传输，兼容旧版单轮请求。
