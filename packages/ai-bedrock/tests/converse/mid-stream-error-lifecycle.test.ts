import { describe, expect, it } from 'vitest'
import { EventType, chat } from '@tanstack/ai'
import { resolveDebugOption } from '@tanstack/ai/adapter-internals'
import { BedrockConverseTextAdapter } from '../../src/adapters/converse-text'
import { processConverseStream } from '../../src/converse/stream-processor'
import type { ConverseStreamOutput } from '@aws-sdk/client-bedrock-runtime'
import type { AdapterYieldChunk } from '@tanstack/ai'

const model = 'us.amazon.nova-pro-v1:0'

type Fixture = { [K in keyof ConverseStreamOutput]?: unknown }

class StubConverseAdapter extends BedrockConverseTextAdapter<typeof model> {
  constructor(
    private readonly makeStream: () => AsyncIterable<ConverseStreamOutput>,
  ) {
    super({ apiKey: 'test-key' }, model)
  }

  protected override async sendStream(): Promise<
    AsyncIterable<ConverseStreamOutput>
  > {
    return this.makeStream()
  }
}

function adapterFromEvents(events: Array<Fixture>) {
  return new StubConverseAdapter(async function* () {
    for (const event of events) yield event as ConverseStreamOutput
  })
}

async function collectChunks<T>(stream: AsyncIterable<T>): Promise<Array<T>> {
  const chunks: Array<T> = []
  for await (const chunk of stream) {
    chunks.push(chunk)
  }
  return chunks
}

function messageIdOf(chunk: unknown): string | undefined {
  if (
    chunk &&
    typeof chunk === 'object' &&
    'messageId' in chunk &&
    typeof chunk.messageId === 'string'
  ) {
    return chunk.messageId
  }
  return undefined
}

const structuredOptions = {
  chatOptions: {
    threadId: 'thread-structured',
    model,
    messages: [{ role: 'user' as const, content: 'Return JSON' }],
    logger: resolveDebugOption(false),
  },
  outputSchema: {
    type: 'object',
    properties: { value: { type: 'number' } },
  },
}

describe('Bedrock Converse mid-stream error lifecycle', () => {
  it('closes an open text message before RUN_ERROR with matching messageId on an in-band throttlingException', async () => {
    const adapter = adapterFromEvents([
      { messageStart: { role: 'assistant' } },
      {
        contentBlockDelta: {
          contentBlockIndex: 0,
          delta: { text: 'Partial answer' },
        },
      },
      {
        throttlingException: Object.assign(new Error('Rate exceeded'), {
          name: 'ThrottlingException',
          $fault: 'client',
          $metadata: { httpStatusCode: 429 },
        }),
      },
    ])

    const chunks = await collectChunks(
      chat({
        adapter,
        threadId: 'thread-text-error',
        messages: [{ role: 'user', content: 'Hello' }],
      }),
    )
    const types = chunks.map((chunk) => chunk.type)
    const startChunk = chunks.find(
      (chunk) => chunk.type === EventType.TEXT_MESSAGE_START,
    )
    const endChunk = chunks.find(
      (chunk) => chunk.type === EventType.TEXT_MESSAGE_END,
    )

    expect(
      types.filter((t) => t === EventType.TEXT_MESSAGE_START),
    ).toHaveLength(1)
    expect(types.filter((t) => t === EventType.TEXT_MESSAGE_END)).toHaveLength(
      1,
    )
    expect(messageIdOf(startChunk)).toBeTruthy()
    expect(messageIdOf(endChunk)).toBe(messageIdOf(startChunk))
    expect(types.indexOf(EventType.TEXT_MESSAGE_END)).toBeLessThan(
      types.indexOf(EventType.RUN_ERROR),
    )
  })

  it('closes an open reasoning block before RUN_ERROR on a mid-stream error', async () => {
    const adapter = adapterFromEvents([
      { messageStart: { role: 'assistant' } },
      {
        contentBlockDelta: {
          contentBlockIndex: 0,
          delta: { reasoningContent: { text: 'Step 1...' } },
        },
      },
      {
        modelStreamErrorException: Object.assign(
          new Error('Model stream failed'),
          {
            name: 'ModelStreamErrorException',
            $fault: 'server',
            $metadata: { httpStatusCode: 500 },
          },
        ),
      },
    ])

    const types = (
      await collectChunks(
        chat({
          adapter,
          threadId: 'thread-reasoning-error',
          messages: [{ role: 'user', content: 'Think' }],
        }),
      )
    ).map((chunk) => chunk.type)

    expect(
      types.filter((t) => t === EventType.REASONING_MESSAGE_START),
    ).toHaveLength(1)
    expect(
      types.filter((t) => t === EventType.REASONING_MESSAGE_END),
    ).toHaveLength(1)
    expect(types.filter((t) => t === EventType.REASONING_END)).toHaveLength(1)
    expect(types.indexOf(EventType.REASONING_MESSAGE_END)).toBeLessThan(
      types.indexOf(EventType.REASONING_END),
    )
    expect(types.indexOf(EventType.REASONING_END)).toBeLessThan(
      types.indexOf(EventType.RUN_ERROR),
    )
  })

  it('closes open text without duplicating an already-closed reasoning block or closing a partial tool call', async () => {
    const adapter = new StubConverseAdapter(async function* () {
      yield { messageStart: { role: 'assistant' } } as ConverseStreamOutput
      yield {
        contentBlockDelta: {
          contentBlockIndex: 0,
          delta: { reasoningContent: { text: 'Plan' } },
        },
      } as ConverseStreamOutput
      yield {
        contentBlockDelta: {
          contentBlockIndex: 1,
          delta: { text: 'Calling tool' },
        },
      } as ConverseStreamOutput
      yield {
        contentBlockStart: {
          contentBlockIndex: 2,
          start: { toolUse: { toolUseId: 'tool-1', name: 'lookup' } },
        },
      } as ConverseStreamOutput
      yield {
        contentBlockDelta: {
          contentBlockIndex: 2,
          delta: { toolUse: { input: '{"partial":' } },
        },
      } as ConverseStreamOutput
      throw new Error('Socket reset')
    })

    const types = (
      await collectChunks(
        chat({
          adapter,
          threadId: 'thread-thrown-error',
          messages: [{ role: 'user', content: 'Run tool' }],
        }),
      )
    ).map((chunk) => chunk.type)

    expect(
      types.filter((t) => t === EventType.REASONING_MESSAGE_END),
    ).toHaveLength(1)
    expect(types.filter((t) => t === EventType.REASONING_END)).toHaveLength(1)
    expect(types.filter((t) => t === EventType.TEXT_MESSAGE_END)).toHaveLength(
      1,
    )
    expect(types).not.toContain(EventType.TOOL_CALL_END)
    expect(types.indexOf(EventType.TEXT_MESSAGE_END)).toBeLessThan(
      types.indexOf(EventType.RUN_ERROR),
    )
  })

  it('closes open text with matching messageId before RUN_ERROR in structuredOutputStream', async () => {
    const adapter = adapterFromEvents([
      { messageStart: { role: 'assistant' } },
      {
        contentBlockStart: {
          contentBlockIndex: 0,
          start: { toolUse: { toolUseId: 's', name: 'structured_output' } },
        },
      },
      {
        contentBlockDelta: {
          contentBlockIndex: 0,
          delta: { toolUse: { input: '{"value":' } },
        },
      },
      {
        internalServerException: Object.assign(new Error('Internal failure'), {
          name: 'InternalServerException',
          $fault: 'server',
          $metadata: { httpStatusCode: 500 },
        }),
      },
    ])

    const chunks: Array<AdapterYieldChunk> = await collectChunks(
      adapter.structuredOutputStream(structuredOptions),
    )
    const types = chunks.map((chunk) => chunk.type)
    const startChunk = chunks.find(
      (chunk) => chunk.type === EventType.TEXT_MESSAGE_START,
    )
    const endChunk = chunks.find(
      (chunk) => chunk.type === EventType.TEXT_MESSAGE_END,
    )

    expect(
      types.filter((t) => t === EventType.TEXT_MESSAGE_START),
    ).toHaveLength(1)
    expect(types.filter((t) => t === EventType.TEXT_MESSAGE_END)).toHaveLength(
      1,
    )
    expect(messageIdOf(startChunk)).toBeTruthy()
    expect(messageIdOf(endChunk)).toBe(messageIdOf(startChunk))
    expect(types.indexOf(EventType.TEXT_MESSAGE_END)).toBeLessThan(
      types.indexOf(EventType.RUN_ERROR),
    )
  })

  it('returns done immediately on early consumer cancellation after text starts', async () => {
    let sourceClosed = false
    const source = (async function* (): AsyncIterable<ConverseStreamOutput> {
      try {
        yield { messageStart: { role: 'assistant' } } as ConverseStreamOutput
        yield {
          contentBlockDelta: {
            contentBlockIndex: 0,
            delta: { text: 'Partial' },
          },
        } as ConverseStreamOutput
        yield {
          contentBlockDelta: {
            contentBlockIndex: 0,
            delta: { text: ' more' },
          },
        } as ConverseStreamOutput
      } finally {
        sourceClosed = true
      }
    })()

    let id = 0
    const iterator = processConverseStream(source, () => `id-${++id}`, {
      threadId: 'thread-cancel',
      model,
    })[Symbol.asyncIterator]()

    let step = await iterator.next()
    while (!step.done && step.value.type !== EventType.TEXT_MESSAGE_START) {
      step = await iterator.next()
    }
    expect(step.done).toBe(false)

    await expect(iterator.return?.()).resolves.toEqual({
      done: true,
      value: undefined,
    })
    expect(sourceClosed).toBe(true)
  })

  it('emits no END event when an error arrives before any message or reasoning starts', async () => {
    const errorEvent: Fixture = {
      serviceUnavailableException: Object.assign(
        new Error('Service unavailable'),
        {
          name: 'ServiceUnavailableException',
          $fault: 'server',
          $metadata: { httpStatusCode: 503 },
        },
      ),
    }

    const chatTypes = (
      await collectChunks(
        chat({
          adapter: adapterFromEvents([
            { messageStart: { role: 'assistant' } },
            errorEvent,
          ]),
          threadId: 'thread-early-error',
          messages: [{ role: 'user', content: 'Hello' }],
        }),
      )
    ).map((chunk) => chunk.type)

    expect(chatTypes).toContain(EventType.RUN_ERROR)
    expect(chatTypes).not.toContain(EventType.TEXT_MESSAGE_END)
    expect(chatTypes).not.toContain(EventType.REASONING_MESSAGE_END)
    expect(chatTypes).not.toContain(EventType.REASONING_END)

    const structuredTypes = (
      await collectChunks(
        adapterFromEvents([
          { messageStart: { role: 'assistant' } },
          errorEvent,
        ]).structuredOutputStream(structuredOptions),
      )
    ).map((chunk) => chunk.type)

    expect(structuredTypes).toContain(EventType.RUN_ERROR)
    expect(structuredTypes).not.toContain(EventType.TEXT_MESSAGE_END)
  })

  it('keeps normal chat and structuredOutputStream lifecycles balanced without duplicate END events', async () => {
    const chatTypes = (
      await collectChunks(
        chat({
          adapter: adapterFromEvents([
            { messageStart: { role: 'assistant' } },
            {
              contentBlockDelta: {
                contentBlockIndex: 0,
                delta: { reasoningContent: { text: 'Thought' } },
              },
            },
            {
              contentBlockDelta: {
                contentBlockIndex: 1,
                delta: { text: 'Answer' },
              },
            },
            { messageStop: { stopReason: 'end_turn' } },
          ]),
          threadId: 'thread-normal',
          messages: [{ role: 'user', content: 'Hi' }],
        }),
      )
    ).map((chunk) => chunk.type)

    expect(
      chatTypes.filter((t) => t === EventType.REASONING_MESSAGE_END),
    ).toHaveLength(1)
    expect(chatTypes.filter((t) => t === EventType.REASONING_END)).toHaveLength(
      1,
    )
    expect(
      chatTypes.filter((t) => t === EventType.TEXT_MESSAGE_END),
    ).toHaveLength(1)
    expect(chatTypes.at(-1)).toBe(EventType.RUN_FINISHED)

    const structuredTypes = (
      await collectChunks(
        adapterFromEvents([
          { messageStart: { role: 'assistant' } },
          {
            contentBlockStart: {
              contentBlockIndex: 0,
              start: { toolUse: { toolUseId: 's', name: 'structured_output' } },
            },
          },
          {
            contentBlockDelta: {
              contentBlockIndex: 0,
              delta: { toolUse: { input: '{"value":42}' } },
            },
          },
          { messageStop: { stopReason: 'tool_use' } },
        ]).structuredOutputStream(structuredOptions),
      )
    ).map((chunk) => chunk.type)

    expect(
      structuredTypes.filter((t) => t === EventType.TEXT_MESSAGE_END),
    ).toHaveLength(1)
    expect(structuredTypes.at(-1)).toBe(EventType.RUN_FINISHED)
  })
})
