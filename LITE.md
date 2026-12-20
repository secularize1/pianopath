# 知音 Lite · 网页试弹

从首页「定制练习计划」进入，点「先试弹 5 个音」，依次弹 C4、D4、E4、F4、G4。可以故意把 E4 弹成 F4，弹完查看错音，点「只练这几个音」。试弹与专项重练不会写入成绩。首页「知音跟弹」按当前主课出题，完整跟弹沿用原来的记录规则。

## 两种运行方式

**纯静态网页或单文件**　不请求模型，也不下载权重。浏览器按实际琴键判断音高，在多个错误中取重试最多的位置，同次数优先前一个，截取附近三个音。这里只评估按键，不能判断真实钢琴上的节奏、手型或力度。使用 python tools/build-standalone.py 可重新生成单文件。

**站点服务器提供 AI**　用户照常使用网页。站点管理员在同一台服务器上启动 llama.cpp 和 Python。以下命令适用于 Bash，模型保存在网站目录之外。使用官方 Qwen3-1.7B GGUF，未加载微调权重。

```sh
mkdir -p "$HOME/models"
curl -fL https://huggingface.co/Qwen/Qwen3-1.7B-GGUF/resolve/main/Qwen3-1.7B-Q8_0.gguf -o "$HOME/models/lite.gguf"
echo "061b54daade076b5d3362dac252678d17da8c68f07560be70818cace6590cb1a  $HOME/models/lite.gguf" | sha256sum -c -
llama-server -m "$HOME/models/lite.gguf" --host 127.0.0.1 --port 8080 -c 1024 --jinja --reasoning-budget 0
```

另开终端，在项目根目录运行以下命令。

```sh
PIANOPATH_LITE=1 PIANOPATH_NO_BROWSER=1 python server.py
```

打开终端打印的网址。模型按钮只在后端开启功能后显示。首次点击「请 AI 补充练法」才会发送音高摘要，不带登录 Cookie。模型只在定位、拆分、预读、记忆中选择适用的方法。音名、方向和验收条件由程序生成，模型不能操作页面。正在生成时可以继续练习。单进程同时处理一个请求，每分钟最多 12 次，忙碌、超时或离线时保留浏览器反馈。模型建议可能有误。

公开部署时请使用带 HTTPS、请求限流和连接超时的反向代理，只代理 PianoPath 的端口。保留 Host，禁止外部直连模型端口。按现有项目约定，github.io、pages.dev、netlify.app、vercel.app 等静态域名跳过后端检测。请使用自己的同源域名提供带 AI 的页面。不要将仓库根目录连同数据库作为静态目录公开。正式运营前需要压测、教学审核和隐私说明复核。

## 训练实验

运行 python training/dataset.py 可重建两份 JSONL。仅使用内置 48 课的三音片段和规则生成的示例，未使用学员记录。训练目标是按音高表现选择练法，标签由规则生成，尚未经过教师审核。相同片段只分到一个集合。用 Colab 打开 training/Lite-T4.ipynb，选择 T4 并上传两份 JSONL。默认只试跑三步，正式训练前请先审核模板并增加真实教师编写的案例。下载的适配器需另行评估、合并和转为 GGUF 后才能替换推理权重。验证集和训练集共用模板，验证损失不能作为教学有效性的证据。

## 测试

安装 Playwright 后，设置 CHROME_PATH 指向 Chromium。npm run test:lite 默认检查本地单文件和网页，也可设置 LITE_URL 为不启用模型的本地服务。验证模型时同时设置 LITE_AI=1 和 LITE_URL 指向启用了模型的服务。npm run check 检查课程、版本和页面结构。
