---
'@tanstack/ai-client': patch
---

Wire `cancelUrl` in `fetchJson` so `ChatClient.stop()` posts `{ runId, threadId }` to the configured cancel endpoint.
