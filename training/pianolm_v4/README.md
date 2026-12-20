# PianoLM V4 · 音乐学习顺序实验

在现有 Windows / Jupyter 环境打开 **PianoLM-V4.ipynb**，选用 V3 的内核，确认第一格的 BASE 指向原始 Qwen3-0.6B Transformers 目录。项目不含底座和训练后的权重，不调用在线推理。继续使用已跑通的 torch、transformers、peft、pandas、matplotlib，无需更换 CUDA。先运行到第 3 节，确认成功再启用第 4 节。

## 先看一个例子

```python
from engine import scale, triad
print(scale('D'))         # D E F# G A B C#
print(triad('D',5,2))     # E A C#
```

engine.py 先按字母找出正确的音级，再按半音差添加升降号。构建三和弦时先按三度叠置，再轮换音序。训练样本同时提供简答、推导、对比和错音纠正。原位和转位使用密集排列，文本用 #、b、##、bb。三重变化音组合排除。旋律小调采用古典上行。音高按 C4=60 和 A4=440 Hz，88 键范围是 A0 到 C8。指法只覆盖常见 C/G/D/A/E 大调的一、二八度音阶及 C/G 主和弦琶音示例，个体选择可能不同。

## 数据与评测

| 课程 | 内容 | 训练条数 |
|---|---|---:|
| 1 | 基础 850、调性 2300、MIDI 850 | 4000 |
| 2 | 音程 1300、和弦 1550、转位 1250、综合 900 | 5000 |
| 3 | 指法 1400、节奏 600、纠错 1000 | 3000 |

相较最初规划，把 MIDI 提前纳入基础阶段。教学重点是规则化纠错。少量踏板、练习和安全建议在 teaching.tsv 中。所有样本尚待教师审阅，schema_checked 仅标示经过结构、重复和分组检查。可编辑 dataset.py、engine.py 和 teaching.tsv 后重新生成，修改后请另开实验。不要直接改 data 中的导出文件。

PianoBench v1 覆盖十类任务，每类 30% 用于开发，70% 留作盲测。共 300 道开发题和 700 道盲测题。训练、开发与盲测按类别和任务组合分组，排除相同问题及同组改写。例如调性按调式与起音分组，转位按根音、和弦属性与位置分组。不同任务仍可能共享答案、音列和基础事实。模板来自同一套引擎，不能据此推断真实课堂效果。盲测答案本机可见，选定候选前不要查看。regression.json 另存 V2/V3 的原题 14、留出 41、调性 36，训练可能见过，只用于历史回归。

固定题集与数据指纹见 data/manifest.json。Notebook 用当前脚本重新生成，比较不同机器时先核对指纹。若需要长期固定数据，请保留原始包和生成版本。历史题检查文本严格一致率，注意指法说明可有等价表述。音名列表另兼容常用分隔符和升降符号。逐题 JSONL 分别记录 exact、correct、count_ok、letters_ok、first_ok、accidental_only 及适用时的 tones_ok。first_ok 只判断第一个音，转位后的最低音未必是根音。

## 三组怎么比

每一组从相同底座开始，LoRA rank 8、alpha 16、dropout 0.05。固定每八条更新一次，每条回答平均损失等权，忽略提示词和填充。AdamW 峰值学习率 0.0001，前 5% 预热，随后余弦衰减。默认两遍预算。A 随机混合，B 阶段内各学两遍，C 在 B 基础上把后两阶段第二遍的 20% 替换为先前阶段样本，按有放回复习抽样。各组至少见过每条入选训练样本一次。相同更新数并不保证完全相同的 token 数与耗时。

| 规模 | 每组训练题 | 开发题 | 每组更新次数 |
|---|---:|---:|---:|
| smoke | 最长 24 条 | 2 | 3 |
| pilot | 分层抽样 1200 | 60 | 300 |
| full | 12000 | 300 | 3000 |

pilot 仅供快速筛查。每组在相同步数检查。dev_macro 是每个开发类别规范化命中率的算术平均，同分以 dev_loss 较低者优先。metrics.csv 的训练损失是本段平均。best.json 指向最佳开发检查点，latest.json 指向最后一次可恢复检查点。比较最后一步和最佳值，避免混淆两者。固定种子单次实验不能证明某种方案稳定占优。正式试验前决定选组规则。选定候选后再跑盲测。

## 断点与文件

每 100 步及评估节点保存进度。仅最新检查点保留优化器、调度器、步数与随机数状态，已评估节点保留适配器和报告。中断后使用相同环境、底座和参数重跑 Notebook 对应单元。若首次检查点前退出，换 TAG 重试。显存不足先降低 MICRO 至 2 或 1 并重跑各组。只恢复自己生成的检查点。跨显卡、驱动或框架版本不能保证逐位复现。训练与报告目录 runs/ 默认不入库。

命令行也可以单独运行。以下示例在 PowerShell 中演示暂停与恢复。

```powershell
$base = 'D:\code\llm-learning\PianoLM\models\Qwen3-0.6B'
python dataset.py
python -m unittest test_rules
python train.py --base $base --out runs/demo/A --arm A --size pilot --pause 50
python train.py --base $base --out runs/demo/A --arm A --size pilot --resume
python compare.py runs/demo
```

可选的 python -m unittest test_resume 在独立进程 CPU 上执行微型模型恢复测试。--patience 默认为 0，确保对照组总步数相同。正数只在最后阶段开启早停，不适合固定预算对照。评测会逐条生成回答，一段时间没有训练日志属于正常现象。Notebook 第 4 节会在试验目录生成 reports.zip，包含表格、最佳检查点回答及配置，不含权重。配置含本机模型目录，分享给他人前注意路径隐私。
