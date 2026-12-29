import { createServer } from 'node:http'
import { ChatClient, fetchJson } from '@tanstack/ai-client'
import { expect, test } from '@playwright/test'
import type { AddressInfo } from 'node:net'

interface RecordedCancel {
  authorization: string | undefined
  body: { runId?: string; threadId?: string }
}

function readJsonBody(
  req: import('node:http').IncomingMessage,
): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Array<Buffer> = []
    req.on('data', (chunk: Buffer) => chunks.push(chunk))
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')))
      } catch (err) {
        reject(err)
      }
    })
    req.on('error', reject)
  })
}

async function startLoopbackServer() {
  const cancels: Array<RecordedCancel> = []

  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')

    if (req.method === 'POST' && url.pathname === '/api/chat/cancel') {
      void readJsonBody(req).then((body) => {
        cancels.push({
          authorization: req.headers.authorization,
          body: body as { runId?: string; threadId?: string },
        })
        res.statusCode = 204
        res.end()
      })
      return
    }

    if (req.method === 'POST' && url.pathname === '/api/chat') {
      void readJsonBody(req).then((body) => {
        const threadId = String(body.threadId ?? '')
        const runId = String(body.runId ?? '')
        res.statusCode = 200
        res.setHeader('Content-Type', 'application/json')
        res.end(
          JSON.stringify({
            chunks: [
              {
                type: 'RUN_STARTED',
                threadId,
                runId,
                timestamp: Date.now(),
              },
              {
                type: 'TEXT_MESSAGE_START',
                messageId: 'msg-1',
                role: 'assistant',
                timestamp: Date.now(),
              },
            ],
            offset: '1',
            done: false,
          }),
        )
      })
      return
    }

    if (req.method === 'GET' && url.pathname === '/api/chat') {
      res.statusCode = 200
      res.setHeader('Content-Type', 'application/json')
      res.end(JSON.stringify({ chunks: [], offset: '1', done: false }))
      return
    }

    res.statusCode = 404
    res.end()
  })

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  const baseUrl = `http://127.0.0.1:${port}`

  return {
    baseUrl,
    cancels,
    close: async () => {
      server.closeAllConnections()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    },
  }
}

test.describe('fetchJson cancelUrl over loopback HTTP', () => {
  test('ChatClient.stop() posts { runId, threadId } to cancelUrl', async () => {
    const server = await startLoopbackServer()
    const client = new ChatClient({
      threadId: 'thread-json-cancel-e2e',
      connection: fetchJson(`${server.baseUrl}/api/chat`, {
        cancelUrl: `${server.baseUrl}/api/chat/cancel`,
        headers: { Authorization: 'Bearer e2e-token' },
        pollIntervalMs: 50,
      }),
    })

    try {
      void client.sendMessage('start long run')
      await expect.poll(() => client.getSnapshot().status).toBe('streaming')
      const runId = client.getCurrentRunId()
      expect(runId).toEqual(expect.any(String))

      client.stop()

      await expect.poll(() => server.cancels.length).toBe(1)
      expect(server.cancels[0]).toEqual({
        authorization: 'Bearer e2e-token',
        body: {
          runId,
          threadId: 'thread-json-cancel-e2e',
        },
      })
      expect(client.getSnapshot().status).toBe('ready')
    } finally {
      client.unsubscribe()
      await server.close()
    }
  })

  test('omitting cancelUrl leaves cancelRun undefined and sends no cancel POST on stop()', async () => {
    const server = await startLoopbackServer()
    const connection = fetchJson(`${server.baseUrl}/api/chat`, {
      pollIntervalMs: 50,
    })
    expect(connection.cancelRun).toBeUndefined()

    const client = new ChatClient({
      threadId: 'thread-json-no-cancel-e2e',
      connection,
    })

    try {
      void client.sendMessage('start without cancelUrl')
      await expect.poll(() => client.getSnapshot().status).toBe('streaming')

      client.stop()

      await expect.poll(() => client.getSnapshot().status).toBe('ready')
      await new Promise((resolve) => setTimeout(resolve, 100))
      expect(server.cancels).toHaveLength(0)
    } finally {
      client.unsubscribe()
      await server.close()
    }
  })
})
