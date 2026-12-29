import { expect, test } from '@playwright/test'
import { EventType, chat } from '@tanstack/ai'
import { resolveDebugOption } from '@tanstack/ai/adapter-internals'
import { BedrockConverseTextAdapter } from '@tanstack/ai-bedrock'

const model = 'us.amazon.nova-pro-v1:0'

class FailingConverseAdapter extends BedrockConverseTextAdapter<typeof model> {
  constructor(private readonly mode: 'text' | 'reasoning' | 'structured') {
    super({ apiKey: 'test-key' }, model)
  }

  protected override async sendStream() {
    const mode = this.mode
    return (async function* () {
      yield { messageStart: { role: 'assistant' as const } }
      if (mode === 'text') {
        yield {
          contentBlockDelta: {
            contentBlockIndex: 0,
            delta: { text: 'Partial' },
          },
        }
      } else if (mode === 'reasoning') {
        yield {
          contentBlockDelta: {
            contentBlockIndex: 0,
            delta: { reasoningContent: { text: 'Step 1' } },
          },
        }
      } else {
        yield {
          contentBlockDelta: {
            contentBlockIndex: 0,
            delta: { toolUse: { input: '{"value":' } },
          },
        }
      }
      throw new Error('stream failed')
    })()
  }
}

async function collectTypes(stream: AsyncIterable<{ type: string }>) {
  const types: Array<string> = []
  for await (const chunk of stream) types.push(chunk.type)
  return types
}

test('BedrockConverseTextAdapter closes open text, reasoning, and structured output before RUN_ERROR', async () => {
  const textTypes = await collectTypes(
    chat({
      adapter: new FailingConverseAdapter('text'),
      threadId: 'e2e-bedrock-text-error',
      messages: [{ role: 'user', content: 'Hello' }],
    }),
  )
  expect(textTypes.slice(-2)).toEqual([
    EventType.TEXT_MESSAGE_END,
    EventType.RUN_ERROR,
  ])

  const reasoningTypes = await collectTypes(
    chat({
      adapter: new FailingConverseAdapter('reasoning'),
      threadId: 'e2e-bedrock-reasoning-error',
      messages: [{ role: 'user', content: 'Think' }],
    }),
  )
  expect(reasoningTypes.slice(-3)).toEqual([
    EventType.REASONING_MESSAGE_END,
    EventType.REASONING_END,
    EventType.RUN_ERROR,
  ])

  const structuredTypes = await collectTypes(
    new FailingConverseAdapter('structured').structuredOutputStream({
      chatOptions: {
        threadId: 'e2e-bedrock-structured-error',
        model,
        messages: [{ role: 'user', content: 'Return JSON' }],
        logger: resolveDebugOption(false),
      },
      outputSchema: {
        type: 'object',
        properties: { value: { type: 'number' } },
      },
    }),
  )
  expect(structuredTypes.slice(-2)).toEqual([
    EventType.TEXT_MESSAGE_END,
    EventType.RUN_ERROR,
  ])
})
