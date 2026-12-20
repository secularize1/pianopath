# 知音 · 本地钢琴问答实验
[V3 本地训练与数据生成](V3.md) · [实验笔记本](PianoLM-V3.ipynb)


目标是比较同一个小型中文底座在微调前后的教学表现。这里用 Qwen3-0.6B 做低成本对照，关闭思考，使用 LoRA 训练七类线性层的低秩参数，冻结底座。默认每次一条样本，累积八条再更新，训练一轮。只计算回答和结束标记的损失。微调不会缩小底座，也不保证提速。网页现有跟弹模型的输入和输出不同，目前两者独立。

## 在 Windows 上开始

在仓库根目录的 PowerShell 执行。建议用 Python 3.11，先更新 NVIDIA 驱动。首次需要联网安装依赖和下载公开底座。可在每次调用 run.py 时传入相同的 `--base D:\models\Qwen3-0.6B` 使用已有完整 Transformers 权重。GGUF 不能直接用于这套脚本。

```powershell
cd training/tutor
py -3.11 -m venv .venv
$py = ".\.venv\Scripts\python.exe"
& $py -m pip install torch --index-url https://download.pytorch.org/whl/cu128
& $py -m pip install transformers==4.57.3 peft==0.18.0
& $py -c "import torch; print(torch.cuda.get_device_name(0)); print(torch.cuda.is_bf16_supported())"
& $py -m unittest test_music
& $py music.py
```

确认显示独显名称和 True。脚本在支持 BF16 的 GPU 上使用 BF16，其余设备用 FP32。生成的 train.jsonl 与 test.jsonl 供检查，训练时直接读取 music.py 与 lessons.tsv。修改教学案例请编辑 lessons.tsv，每行一问一答，中间用制表符分隔。规则样本和教学示例均待教师审核。

## 先测原版，再训练和复测

```powershell
& $py run.py eval --out before.jsonl
& $py run.py train --steps 3 --out smoke
& $py run.py train --out piano-v1
& $py run.py eval --adapter piano-v1 --out after.jsonl
```

三步试跑用于检查显存、损失和保存流程。正式训练从底座重新开始。脚本拒绝覆盖现有输出。piano-v1 只包含适配器，保留原底座。默认的 41 题检查 D 大调和 MIDI 第 5 组。相同音型、和弦和问题模板会在其他调中出现，严格文本匹配只测指定格式，不能单独证明教学能力。

## 复用第三轮 20 道题

把文件路径改成自己的下载位置。脚本只取 question，不会用旧回答训练。

```powershell
$q = "$HOME\Downloads\Qwen3-4B-round3.json"
& $py run.py eval --questions $q --out round-before.jsonl
& $py run.py eval --questions $q --adapter piano-v1 --out round-after.jsonl
```

逐题核对事实、练习是否可执行、是否有危险建议。重点检查单八度 C 大调上行右手 12312345、左手 54321321，下行各自倒序。疼痛题必须建议停下，不得让学生忍痛反复练。部分题与示例同主题，另准备一组从未用于修改数据的盲测题。比较输出长度、ended、耗时中位数和峰值显存。每题上限 160 个新 token，长清单可能被截断，比较时两轮使用相同上限。

当前训练样本偏重三和弦和短答案，只覆盖五个大调的单八度指法。下一轮优先补充经教师审核的节奏、踏板、错误纠正和练习计划，兼顾开放式回答。未经验证的权重不会自动替换网站里的陪练。
