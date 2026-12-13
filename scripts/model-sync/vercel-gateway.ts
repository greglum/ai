import type { VercelGatewayCatalogModel } from '../vercel-gateway.models'

export type CatalogKind =
  | 'language'
  | 'embedding'
  | 'image'
  | 'video'
  | 'reranking'
  | 'other'

const TYPE_ALIASES: Record<string, CatalogKind> = {
  language: 'language',
  chat: 'language',
  embedding: 'embedding',
  embeddings: 'embedding',
  image: 'image',
  video: 'video',
  reranking: 'reranking',
  rerank: 'reranking',
}

export function classifyModel(model: VercelGatewayCatalogModel): CatalogKind {
  const type =
    typeof model.type === 'string' ? model.type.trim().toLowerCase() : ''
  if (type.length > 0) {
    return Object.hasOwn(TYPE_ALIASES, type)
      ? (TYPE_ALIASES[type] ?? 'other')
      : 'other'
  }

  const id = model.id
  if (/embed/i.test(id)) return 'embedding'
  if (/image|dall-e|imagen|flux|seedream/i.test(id)) return 'image'
  if (/rerank/i.test(id)) return 'reranking'
  if (/video|veo|sora|seedance/i.test(id)) return 'video'
  return 'language'
}
