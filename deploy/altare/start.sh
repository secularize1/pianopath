#!/bin/bash
set -eu
cd "$(dirname "$0")"
for file in piano.gguf api.py; do
  [ -s "$file" ] || { echo "Missing $PWD/$file"; exit 1; }
done
[ "$(uname -m)" = x86_64 ] || { echo "Requires Linux x86_64"; exit 1; }
if ! command -v curl >/dev/null || ! command -v python3 >/dev/null || ! dpkg -s libgomp1 >/dev/null 2>&1; then
  apt-get update
  apt-get install -y curl ca-certificates python3 libgomp1
fi
fetch(){
  if [ ! -f "$1" ]; then
    curl -fL --retry 3 "$2" -o "$1.part"
    echo "$3  $1.part" | sha256sum -c -
    mv "$1.part" "$1"
  else
    echo "$3  $1" | sha256sum -c -
  fi
}
fetch bin.tgz https://github.com/ggml-org/llama.cpp/releases/download/b13758/llama-b13758-bin-ubuntu-x64.tar.gz 56acd04ffc0ed905ea639169f116025f00704fed52ec8e4b8aafea79075608db
if [ ! -x llama-b13758/llama-server ] || [ ! -f llama-b13758/.ready ]; then
  mkdir -p llama-b13758
  tar -xzf bin.tgz -C llama-b13758 --strip-components=1
  ./llama-b13758/llama-server --version
  touch llama-b13758/.ready
fi
fetch base.gguf https://huggingface.co/Qwen/Qwen3-0.6B-GGUF/resolve/main/Qwen3-0.6B-Q8_0.gguf 9465e63a22add5354d9bb4b99e90117043c7124007664907259bd16d043bb031
exec python3 -u api.py
