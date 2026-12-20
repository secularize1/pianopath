"""Local Qwen3 LoRA smoke test, training and greedy evaluation."""
import argparse
import json
import random
import time
from pathlib import Path

import torch
from peft import LoraConfig, PeftModel, get_peft_model
from transformers import AutoModelForCausalLM, AutoTokenizer

from music import SYSTEM, dataset


def prompt(tok, question):
    encoded = tok.apply_chat_template([
        {'role': 'system', 'content': SYSTEM},
        {'role': 'user', 'content': question},
    ], tokenize=True, add_generation_prompt=True, enable_thinking=False)
    # Transformers can return a BatchEncoding instead of a flat list.
    ids = encoded if isinstance(encoded, list) else encoded["input_ids"]
    if ids and isinstance(ids[0], list):
        if len(ids) != 1:
            raise ValueError("Expected one tokenized prompt")
        ids = ids[0]
    return list(ids)


def train(model, tok, rows, steps, out):
    model = get_peft_model(model, LoraConfig(
        task_type='CAUSAL_LM', r=8, lora_alpha=16, lora_dropout=0.05,
        target_modules=['q_proj', 'k_proj', 'v_proj', 'o_proj', 'gate_proj', 'up_proj', 'down_proj']))
    model.print_trainable_parameters()
    model.train()
    optimizer = torch.optim.AdamW((p for p in model.parameters() if p.requires_grad), lr=1e-4)
    random.shuffle(rows)
    batches = [rows[i:i+8] for i in range(0, len(rows), 8)]
    if steps:
        batches = batches[:steps]
    for step, batch in enumerate(batches, 1):
        optimizer.zero_grad(set_to_none=True)
        total = 0.
        for item in batch:
            prefix = prompt(tok, item['question'])
            target = tok.encode(item['answer'], add_special_tokens=False) + [tok.eos_token_id]
            if len(prefix) + len(target) > 384:
                raise ValueError('样本超过 384 tokens，请先检查内容')
            inputs = torch.tensor([prefix + target], device=model.device)
            labels = torch.tensor([[-100] * len(prefix) + target], device=model.device)
            loss = model(input_ids=inputs, labels=labels, use_cache=False).loss / len(batch)
            loss.backward()
            total += loss.detach().item()
        torch.nn.utils.clip_grad_norm_(model.parameters(), 1., error_if_nonfinite=True)
        optimizer.step()
        print(f'{step}/{len(batches)} loss={total:.4f}', flush=True)
    model.save_pretrained(out)


@torch.inference_mode()
def evaluate(model, tok, rows, out):
    model.eval()
    hits = 0
    with out.open('x', encoding='utf-8') as f:
        for row in rows:
            x = torch.tensor([prompt(tok, row['question'])], device=model.device)
            start = time.perf_counter()
            ids = model.generate(input_ids=x, attention_mask=torch.ones_like(x), do_sample=False,
                                 max_new_tokens=160, pad_token_id=tok.eos_token_id)[0, x.size(1):].tolist()
            answer = tok.decode(ids, skip_special_tokens=True).strip()
            result = dict(question=row['question'], output=answer, tokens=len(ids),
                          seconds=round(time.perf_counter()-start, 3), ended=ids[-1] == tok.eos_token_id)
            if 'answer' in row:
                result.update(expected=row['answer'], exact=answer == row['answer'])
                hits += int(result['exact'])
            print(json.dumps(result, ensure_ascii=False), file=f, flush=True)
            print(row['question'], answer, flush=True)
    if 'answer' in rows[0]:
        print('严格文本匹配', hits, '/', len(rows))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('mode', choices=['train', 'eval'])
    parser.add_argument('--base', default='Qwen/Qwen3-0.6B')
    parser.add_argument('--out', type=Path, required=True)
    parser.add_argument('--adapter', type=Path)
    parser.add_argument('--questions', type=Path, help='第三轮 JSON，仅提取 question')
    parser.add_argument('--steps', type=int, default=0, help='默认训练一轮')
    args = parser.parse_args()
    if args.out.exists() or args.steps < 0:
        parser.error('输出路径已存在或步数无效')
    if args.mode == 'train' and (args.adapter or args.questions):
        parser.error('adapter 和 questions 仅用于评估')
    if args.mode == 'eval' and args.steps:
        parser.error('steps 仅用于训练')
    torch.manual_seed(42)
    random.seed(42)
    gpu = torch.cuda.is_available()
    dtype = torch.bfloat16 if gpu and torch.cuda.is_bf16_supported() else torch.float32
    tok = AutoTokenizer.from_pretrained(args.base)
    model = AutoModelForCausalLM.from_pretrained(args.base, dtype=dtype).to('cuda' if gpu else 'cpu')
    data = dataset()
    if args.mode == 'train':
        train(model, tok, data['train'], args.steps, args.out)
    else:
        if args.adapter:
            model = PeftModel.from_pretrained(model, args.adapter)
        rows = data['test']
        if args.questions:
            rows = [{'question': r['question']} for r in json.loads(args.questions.read_text(encoding='utf-8-sig'))]
            if not rows:
                parser.error('题库为空')
        evaluate(model, tok, rows, args.out)
    if gpu:
        print('PyTorch 峰值显存 GiB', round(torch.cuda.max_memory_allocated()/2**30, 2))


if __name__ == '__main__':
    main()
