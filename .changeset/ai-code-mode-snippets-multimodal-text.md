---
'@tanstack/ai-code-mode-snippets': patch
---

Extract text from TanStack AI `TextPart` (`{ type: 'text', content }`) entries in `selectRelevantSnippets()` instead of replacing multimodal message text with `'[non-text content]'`.
