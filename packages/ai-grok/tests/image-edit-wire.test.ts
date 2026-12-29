import { afterEach, describe, expect, it, vi } from 'vitest'
import { EventType, generateImage } from '@tanstack/ai'
import { createGrokImage } from '../src/adapters/image'
import type { GrokImageConfig } from '../src/adapters/image'

const editPrompt = [
  { type: 'text' as const, content: 'Make the sky purple' },
  {
    type: 'image' as const,
    source: { type: 'url' as const, value: 'https://example.test/source.png' },
  },
]

function jsonResponse(body: unknown, init?: ResponseInit): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
    ...init,
  })
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('GrokImageAdapter.editImages wire behavior', () => {
  it.each<{
    name: string
    defaultHeaders: GrokImageConfig['defaultHeaders']
    expectedCase: string | null
    expectedExtra?: Record<string, string | null>
    replaceHeadersGlobal?: boolean
  }>([
    {
      name: 'plain record with null, undefined, and adapter header overrides',
      defaultHeaders: {
        'X-Case': 'trace-edit-1',
        'X-Removed': null,
        'X-Skipped': undefined,
        authorization: 'Bearer wrong-token',
        'content-type': 'text/plain',
      },
      expectedCase: 'trace-edit-1',
      expectedExtra: { 'x-removed': null, 'x-skipped': null },
    },
    {
      name: 'Headers instance without clobbering adapter headers',
      defaultHeaders: new Headers({
        'X-Case': 'gw-token-1',
        authorization: 'Bearer wrong-token',
        'content-type': 'text/plain',
      }),
      expectedCase: 'gw-token-1',
    },
    {
      name: 'repeated tuple array values',
      defaultHeaders: [
        ['X-Case', 'a'],
        ['X-Case', 'b'],
        ['Authorization', 'Bearer wrong-token'],
        ['Content-Type', 'text/plain'],
      ],
      expectedCase: 'a, b',
    },
    {
      name: 'tuple array clearing an earlier value with null',
      defaultHeaders: [
        ['X-Case', 'old'],
        ['x-case', null],
      ],
      expectedCase: null,
    },
    {
      name: 'tuple array resetting with null then setting a new value',
      defaultHeaders: [
        ['X-Case', 'old'],
        ['x-case', null],
        ['X-Case', 'new'],
      ],
      expectedCase: 'new',
    },
    {
      name: 'plain record clearing a case-variant key with null',
      defaultHeaders: {
        'X-Case': 'old',
        'x-case': null,
      },
      expectedCase: null,
    },
    {
      name: 'plain record clearing an array value with null',
      defaultHeaders: {
        'X-Case': ['old', null],
      },
      expectedCase: null,
    },
    {
      name: 'plain record replacing a case-variant key with the last defined key',
      defaultHeaders: {
        'X-Case': 'old',
        'x-case': 'new',
        'X-Keep': 'kept',
        'x-keep': undefined,
      },
      expectedCase: 'new',
      expectedExtra: { 'x-keep': 'kept' },
    },
    {
      name: 'plain record clearing adapter headers with null still keeps adapter headers',
      defaultHeaders: {
        'X-Case': ['old', null, 'new'],
        authorization: null,
        'content-type': null,
      },
      expectedCase: 'new',
    },
    {
      name: 'Headers instance created before globalThis.Headers is replaced',
      defaultHeaders: new Headers({
        'X-Case': 'cross-constructor-1',
        authorization: 'Bearer wrong-token',
        'content-type': 'text/plain',
      }),
      replaceHeadersGlobal: true,
      expectedCase: 'cross-constructor-1',
    },
    {
      name: 'null defaultHeaders',
      defaultHeaders: null,
      expectedCase: null,
    },
  ])(
    'uses config.fetch and merges defaultHeaders ($name)',
    async ({
      defaultHeaders,
      expectedCase,
      expectedExtra,
      replaceHeadersGlobal,
    }) => {
      const globalFetch = vi.fn(() =>
        Promise.reject(
          new Error('global fetch was called instead of config.fetch'),
        ),
      )
      vi.stubGlobal('fetch', globalFetch)
      if (replaceHeadersGlobal) {
        vi.stubGlobal('Headers', class extends globalThis.Headers {})
      }

      const customFetch = vi.fn(
        async (_input: string | URL | Request, _init?: RequestInit) =>
          jsonResponse({ data: [{ url: 'https://example.test/edited.png' }] }),
      )

      const adapter = createGrokImage(
        'grok-imagine-image-2.0',
        'xai-test-key',
        {
          fetch: customFetch,
          defaultHeaders,
        },
      )

      const result = await generateImage({
        adapter,
        prompt: editPrompt,
        threadId: 'thread-1',
        debug: false,
      })

      expect(result.images).toEqual([
        { url: 'https://example.test/edited.png' },
      ])
      expect(globalFetch).not.toHaveBeenCalled()
      expect(customFetch).toHaveBeenCalledTimes(1)
      expect(customFetch.mock.calls[0]?.[0]).toBe(
        'https://api.x.ai/v1/images/edits',
      )

      const headers = new Headers(customFetch.mock.calls[0]?.[1]?.headers)
      expect(headers.get('x-case')).toBe(expectedCase)
      for (const [key, value] of Object.entries(expectedExtra ?? {})) {
        expect(headers.get(key)).toBe(value)
      }
      expect(headers.get('authorization')).toBe('Bearer xai-test-key')
      expect(headers.get('content-type')).toBe('application/json')
    },
  )

  it('resolves globalThis.fetch at call time when config.fetch is omitted', async () => {
    const adapter = createGrokImage('grok-imagine-image-2.0', 'xai-test-key')
    const lateFetch = vi.fn(
      async (_input: string | URL | Request, _init?: RequestInit) =>
        jsonResponse({ data: [{ url: 'https://example.test/late.png' }] }),
    )
    vi.stubGlobal('fetch', lateFetch)

    const result = await generateImage({
      adapter,
      prompt: editPrompt,
      threadId: 'thread-1',
      debug: false,
    })

    expect(result.images).toEqual([{ url: 'https://example.test/late.png' }])
    expect(lateFetch).toHaveBeenCalledTimes(1)
  })

  it('attaches HTTP status to non-2xx errors and surfaces it on streamed RUN_ERROR.code', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() =>
        Promise.reject(
          new Error('global fetch was called instead of config.fetch'),
        ),
      ),
    )

    const rateLimitFetch = vi.fn(async () =>
      jsonResponse(
        { error: 'Rate limit exceeded' },
        { status: 429, statusText: 'Too Many Requests' },
      ),
    )

    const adapter = createGrokImage('grok-imagine-image-2.0', 'xai-test-key', {
      fetch: rateLimitFetch,
    })

    let caught: unknown
    try {
      await generateImage({
        adapter,
        prompt: editPrompt,
        threadId: 'thread-1',
        debug: false,
      })
    } catch (error) {
      caught = error
    }

    expect(caught).toBeInstanceOf(Error)
    expect((caught as { status?: number }).status).toBe(429)

    const chunks = []
    for await (const chunk of generateImage({
      adapter,
      prompt: editPrompt,
      threadId: 'thread-1',
      stream: true,
      debug: false,
    })) {
      chunks.push(chunk)
    }

    const runError = chunks.find((chunk) => chunk.type === EventType.RUN_ERROR)
    expect(runError).toMatchObject({
      type: EventType.RUN_ERROR,
      code: '429',
    })
  })
})
