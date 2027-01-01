---
name: llm
description: Experimental skill for testing and experimenting with LLM providers and prompts. Use when the user wants to try, benchmark, or debug an LLM call.
---

# LLM Experiment

This is an experimental skill. Use it to quickly test LLM providers configured in HadryCode.

## Available providers
Check HadryCode's `hadrycode.jsonc` config (in `~/.config/hadrycode` on Linux/macOS and `%APPDATA%\hadrycode` on Windows) for the configured providers.

## Quick test (OpenAI-compatible)
```powershell
curl.exe -s -X POST "<baseURL>/chat/completions" `
  -H "Authorization: Bearer <apiKey>" `
  -H "Content-Type: application/json" `
  -d '{"model":"<model>","messages":[{"role":"user","content":"Say hello"}]}'
```

## Notes
- Prefer retrieval over pre-training for provider-specific details.
- Report latency and token usage when benchmarking.
