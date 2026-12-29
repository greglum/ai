import { spawnSync } from 'node:child_process'
import { expect, test } from '@playwright/test'

// Exercise the built @tanstack/ai-code-mode-snippets root export with a real
// mock text adapter so chat() runs end-to-end without external HTTP traffic.
test('selectRelevantSnippets and codeModeWithSnippets extract TextPart.content from multimodal messages', () => {
  const result = spawnSync(
    process.execPath,
    [
      '--input-type=module',
      '--eval',
      `
        import assert from 'node:assert/strict'
        import { toolDefinition } from './packages/ai/dist/esm/index.js'
        import {
          codeModeWithSnippets,
          createMemorySnippetStorage,
          selectRelevantSnippets,
        } from './packages/ai-code-mode-snippets/dist/esm/index.js'

        const storage = createMemorySnippetStorage([
          {
            id: 'id-1',
            name: 'github_prs',
            description: 'Lists open GitHub pull requests',
            code: 'return [];',
            inputSchema: {},
            outputSchema: {},
            usageHints: ['Use when user asks about GitHub PRs'],
            dependsOn: [],
            trustLevel: 'trusted',
            stats: { executions: 10, successRate: 1 },
            createdAt: '',
            updatedAt: '',
          },
        ])

        const capturedPrompts = []
        const mockAdapter = {
          kind: 'text',
          name: 'mock',
          model: 'mock-fast',
          async *chatStream(options) {
            const prompt = String(options.messages[0]?.content ?? '')
            capturedPrompts.push(prompt)
            const reply = prompt.includes('List my open GitHub pull requests')
              ? '["github_prs"]'
              : '[]'
            yield { type: 'RUN_STARTED', runId: 'r1', threadId: options.threadId }
            yield { type: 'TEXT_MESSAGE_START', messageId: 'm1', role: 'assistant' }
            yield { type: 'TEXT_MESSAGE_CONTENT', messageId: 'm1', delta: reply }
            yield { type: 'TEXT_MESSAGE_END', messageId: 'm1' }
            yield {
              type: 'RUN_FINISHED',
              runId: 'r1',
              threadId: options.threadId,
              finishReason: 'stop',
            }
          },
        }

        const messages = [
          {
            role: 'user',
            content: [
              { type: 'text', content: 'List my open GitHub pull requests' },
              {
                type: 'image',
                source: {
                  type: 'url',
                  value: 'https://example.com/screenshot.png',
                },
              },
            ],
          },
        ]

        const selected = await selectRelevantSnippets({
          threadId: 'thread-e2e-direct',
          adapter: mockAdapter,
          messages,
          snippetIndex: await storage.loadIndex(),
          maxSnippets: 5,
          storage,
        })

        assert.deepEqual(
          selected.map((s) => s.name),
          ['github_prs'],
        )
        assert.ok(
          capturedPrompts[0].includes('user: List my open GitHub pull requests\\n---'),
        )
        assert.ok(!capturedPrompts[0].includes('[non-text content]'))

        const listPrsTool = toolDefinition({
          name: 'listPrs',
          description: 'List pull requests',
          inputSchema: { type: 'object', properties: {} },
        }).server(async () => [])

        const cm = await codeModeWithSnippets({
          config: {
            driver: {
              createContext: async () => ({
                execute: async () => ({ success: true, value: null, logs: [] }),
                dispose: async () => {},
              }),
            },
            tools: [listPrsTool],
          },
          adapter: mockAdapter,
          snippets: { storage, maxSnippetsInContext: 5 },
          messages,
          threadId: 'thread-e2e-codemode',
        })

        assert.deepEqual(
          cm.selectedSnippets.map((s) => s.name),
          ['github_prs'],
        )
        assert.ok(cm.toolsRegistry.get('github_prs'))

        const imageOnlySelected = await selectRelevantSnippets({
          threadId: 'thread-e2e-image-only',
          adapter: mockAdapter,
          messages: [
            {
              role: 'user',
              content: [
                {
                  type: 'image',
                  source: {
                    type: 'url',
                    value: 'https://example.com/only-image.png',
                  },
                },
              ],
            },
          ],
          snippetIndex: await storage.loadIndex(),
          maxSnippets: 5,
          storage,
        })

        assert.deepEqual(imageOnlySelected, [])
        assert.ok(
          capturedPrompts[2].includes('user: [non-text content]\\n---'),
        )
        console.log('multimodal snippet selection ok')
      `,
    ],
    {
      cwd: new URL('../../../', import.meta.url),
      encoding: 'utf8',
      timeout: 15_000,
    },
  )

  expect(result.error).toBeUndefined()
  expect(result.status, result.stderr).toBe(0)
  expect(result.stdout).toContain('multimodal snippet selection ok')
})
