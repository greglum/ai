---
'@tanstack/ai-grok': patch
---

Honor `config.fetch` and `config.defaultHeaders` in `GrokImageAdapter.editImages()` and attach the HTTP `status` to non-2xx image edit errors.
