import { createServer } from 'node:http'
import { EventType, generateImage } from '@tanstack/ai'
import { createGrokImage } from '@tanstack/ai-grok'
import { test, expect } from './fixtures'

const editPrompt = [
  { type: 'text' as const, content: 'Make the sky purple' },
  {
    type: 'image' as const,
    source: { type: 'url' as const, value: 'https://example.test/in.png' },
  },
]

test('grok image edit honors config.fetch, defaultHeaders, and HTTP status', async () => {
  const seen: Array<{ path: string; headers: Record<string, unknown> }> = []
  const server = createServer((req, res) => {
    req.resume()
    seen.push({ path: req.url ?? '', headers: { ...req.headers } })
    const ok = seen.length === 1
    res.writeHead(ok ? 200 : 429, { 'Content-Type': 'application/json' })
    res.end(
      ok
        ? '{"data":[{"url":"https://example.test/edited.png"}]}'
        : '{"error":"Rate limit exceeded"}',
    )
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Missing port')

  let customFetchCalls = 0
  const adapter = createGrokImage('grok-imagine-image-2.0', 'xai-e2e-key', {
    baseURL: `http://127.0.0.1:${address.port}/v1`,
    defaultHeaders: { 'X-Custom-Trace': 'e2e-1', authorization: 'Bearer bad' },
    fetch: (input, init) => {
      customFetchCalls++
      return fetch(input, init)
    },
  })

  try {
    const ok = await generateImage({
      adapter,
      prompt: editPrompt,
      threadId: 't1',
      debug: false,
    })
    expect(ok.images).toEqual([{ url: 'https://example.test/edited.png' }])
    expect(seen[0]?.path).toBe('/v1/images/edits')
    expect(seen[0]?.headers['x-custom-trace']).toBe('e2e-1')
    expect(seen[0]?.headers['authorization']).toBe('Bearer xai-e2e-key')
    expect(seen[0]?.headers['content-type']).toBe('application/json')

    const err = await generateImage({
      adapter,
      prompt: editPrompt,
      threadId: 't2',
      debug: false,
    }).catch((e: unknown) => e)
    expect((err as { status?: number }).status).toBe(429)

    const chunks = []
    for await (const c of generateImage({
      adapter,
      prompt: editPrompt,
      threadId: 't3',
      stream: true,
      debug: false,
    })) {
      chunks.push(c)
    }
    expect(chunks.find((c) => c.type === EventType.RUN_ERROR)).toMatchObject({
      code: '429',
    })
    expect(customFetchCalls).toBe(3)
  } finally {
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})
