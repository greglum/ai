---
'@tanstack/ai-bedrock': patch
---

Close open text and reasoning message lifecycles before `RUN_ERROR` when a Bedrock Converse stream fails mid-stream in `chatStream()` or `structuredOutputStream()`.
