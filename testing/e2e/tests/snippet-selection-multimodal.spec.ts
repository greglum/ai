import { spawnSync } from 'node:child_process'
import { expect, test } from '@playwright/test'

// Snippet selection runs on the Node host through chat() and the built package export.
test('selectRelevantSnippets passes TextPart.content to the selection adapter', () => {
  const result = spawnSync(
    process.execPath,
    [
      '--input-type=module',
      '--eval',
      `
        import assert from 'node:assert/strict'
        import { selectRelevantSnippets } from './packages/ai-code-mode-snippets/dist/esm/index.js'

        const item = { name: 'count_stock', description: 'Count inventory items', usageHints: ['stock'] }
        let line = ''
        const adapter = {
          kind: 'text',
          name: 'mock',
          model: 'mock-model',
          async *chatStream({ messages }) {
            line = String(messages[0]?.content ?? '').split('\\n')[2] ?? ''
            yield {
              type: 'TEXT_MESSAGE_CONTENT',
              messageId: 'm1',
              delta: line === 'user: count stock' ? '["count_stock"]' : '[]',
            }
          },
        }

        const hits = await selectRelevantSnippets({
          threadId: 'e2e-multimodal',
          adapter,
          messages: [
            {
              role: 'user',
              content: [
                { type: 'image', source: { type: 'url', value: 'https://example.org/diagram.png' } },
                { type: 'text', content: 'count stock' },
              ],
            },
          ],
          snippetIndex: [item],
          maxSnippets: 1,
          storage: { get: async (name) => (name === item.name ? item : null) },
        })

        assert.equal(line, 'user: count stock')
        assert.deepEqual(hits.map((s) => s.name), ['count_stock'])
      `,
    ],
    { cwd: '../..', encoding: 'utf8' },
  )

  expect(result.status, result.stderr || result.stdout).toBe(0)
})
