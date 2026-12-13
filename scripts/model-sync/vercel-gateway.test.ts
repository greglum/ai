import { describe, expect, it } from 'vitest'
import { classifyModel } from './vercel-gateway'

describe('classifyModel', () => {
  it.each([
    'transcription',
    'speech',
    'evaluation',
    'realtime',
    'extraction',
    ' Speech ',
  ])('classifies non-chat catalog type %j as other', (type) => {
    expect(classifyModel({ id: 'vendor/some-model', type })).toBe('other')
  })

  it('ignores id fallback patterns when a known non-chat type is present', () => {
    expect(
      classifyModel({
        id: 'vendor/video-transcribe',
        type: 'transcription',
      }),
    ).toBe('other')
    expect(
      classifyModel({
        id: 'vendor/embed-eval',
        type: 'evaluation',
      }),
    ).toBe('other')
  })

  it('does not treat Object.prototype keys as known type aliases', () => {
    expect(classifyModel({ id: 'vendor/model', type: 'toString' })).toBe(
      'other',
    )
  })

  it.each([
    ['language', 'language'],
    ['chat', 'language'],
    ['embedding', 'embedding'],
    ['embeddings', 'embedding'],
    ['image', 'image'],
    ['video', 'video'],
    ['reranking', 'reranking'],
    ['rerank', 'reranking'],
  ] as const)('maps known catalog type %j to %j', (type, expected) => {
    expect(classifyModel({ id: 'vendor/some-model', type })).toBe(expected)
  })

  it('falls back to id patterns only when type is missing or blank', () => {
    expect(classifyModel({ id: 'vendor/embed-v1' })).toBe('embedding')
    expect(classifyModel({ id: 'vendor/flux-pro', type: '' })).toBe('image')
    expect(classifyModel({ id: 'vendor/rerank-v1', type: '   ' })).toBe(
      'reranking',
    )
    expect(classifyModel({ id: 'vendor/veo-2' })).toBe('video')
    expect(classifyModel({ id: 'vendor/chat-model' })).toBe('language')
  })
})
