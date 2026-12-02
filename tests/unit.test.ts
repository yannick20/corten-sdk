import { describe, expect, it, vi } from 'vitest'
import {
  buildDocsQueryString,
  cleanVapidPublicKey,
  CortenError,
  init,
  MemoryStorage,
  vapidKeyToUint8Array,
} from '../src/index.js'
import type { WebSocketLike } from '../src/index.js'

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  })
}

describe('buildDocsQueryString', () => {
  it('encodes all Corten V1 filter operators, sort, limit and offset', () => {
    const qs = buildDocsQueryString('tasks', {
      filters: [
        { field: 'done', op: '==', value: false },
        { field: 'status', op: 'in', value: ['open', 'wip'] },
        { field: 'priority', op: '>=', value: 3 },
        { field: 'priority', op: '<', value: 10 },
        { field: 'title', op: 'contains', value: 'rust' },
      ],
      sort: { field: 'created_at', direction: 'desc' },
      limit: 25,
      offset: 50,
    })

    const params = new URLSearchParams(qs)
    expect(params.get('collection')).toBe('tasks')
    expect(params.get('f.done')).toBe('false')
    expect(params.get('f.status.in')).toBe('open,wip')
    expect(params.get('f.priority.gte')).toBe('3')
    expect(params.get('f.priority.lt')).toBe('10')
    expect(params.get('f.title.contains')).toBe('rust')
    expect(params.get('sort')).toBe('created_at:desc')
    expect(params.get('limit')).toBe('25')
    expect(params.get('offset')).toBe('50')
  })
})

describe('CortenError & Retry-After', () => {
  it('parses structured error body and Retry-After header on 429', async () => {
    const fakeFetch = vi.fn<typeof fetch>().mockResolvedValueOnce(
      jsonResponse(
        { error: 'too_many_requests', message: 'quota exceeded' },
        429,
        { 'Retry-After': '3600' },
      ),
    )

    const corten = init({ url: 'http://example.test', apiKey: 'corten_k', fetch: fakeFetch })

    await expect(corten.db.collection('todos').list()).rejects.toMatchObject({
      name: 'CortenError',
      status: 429,
      code: 'too_many_requests',
      message: 'quota exceeded',
      retryAfter: 3600,
    })
  })
})

describe('Auto-refresh mutex on 401', () => {
  it('deduplicates concurrent 401 refreshes into a single /v1/auth/refresh call', async () => {
    let refreshCount = 0

    const fakeFetch = vi.fn<typeof fetch>(async (input, initReq) => {
      const url = String(input)
      const auth = (initReq?.headers as Record<string, string>)?.Authorization

      if (url.endsWith('/v1/auth/refresh')) {
        refreshCount += 1
        await new Promise(r => setTimeout(r, 20))
        return jsonResponse({
          data: {
            access_token: 'fresh-jwt',
            refresh_token: 'fresh-refresh',
            expires_in: 900,
            user_id: 'u-1',
          },
        })
      }

      if (auth === 'Bearer expired-jwt') {
        return jsonResponse({ error: 'unauthorized', message: 'invalid credentials' }, 401)
      }

      if (auth === 'Bearer fresh-jwt') {
        return jsonResponse({ data: [{ id: 'd-1', collection: 'todos', data: { ok: true } }] })
      }

      return jsonResponse({ error: 'unauthorized', message: 'unexpected' }, 401)
    })

    const storage = new MemoryStorage()
    const corten = init({
      url: 'http://example.test',
      apiKey: 'corten_key',
      storage,
      fetch: fakeFetch,
    })

    corten.auth.setSession({
      access_token: 'expired-jwt',
      refresh_token: 'old-refresh',
      expires_in: 900,
      user_id: 'u-1',
    })

    // 3 appels simultanés avec un JWT expiré → 1 seul refresh, 3 succès !
    const [r1, r2, r3] = await Promise.all([
      corten.db.collection('todos').list(),
      corten.db.collection('todos').list(),
      corten.db.collection('todos').list(),
    ])

    expect(refreshCount).toBe(1)
    expect(r1).toHaveLength(1)
    expect(r2).toHaveLength(1)
    expect(r3).toHaveLength(1)
    expect(corten.auth.getSession()?.access_token).toBe('fresh-jwt')
  })
})

describe('VAPID key helpers', () => {
  it('cleans whitespace/quotes and validates 65-byte P-256 uncompressed key', () => {
    const validKey = 'BPC9c31yaWjlAqgrmW5RAcZejg3nnhxHVC_fFZTcrMeV6BooIWIK2ekJNzPdQCzjFeMZQ6jqyKlM5MEqrHV9zAU'
    const dirty = `  "${validKey.slice(0, 40)}\n${validKey.slice(40)}"  `

    expect(cleanVapidPublicKey(dirty)).toBe(validKey)
    expect(vapidKeyToUint8Array(validKey).length).toBe(65)
    expect(() => cleanVapidPublicKey('YWJjZA')).toThrow(/expected 65 bytes/)
    expect(() => cleanVapidPublicKey('too-short')).toThrow(/Invalid VAPID/)
    expect(() => cleanVapidPublicKey('invalid!key')).toThrow(/Invalid VAPID/)
  })
})

describe('Realtime WebSocket multiplexing', () => {
  it('multiplexes subscriptions over one socket and unsubscribes cleanly', () => {
    const sent: string[] = []
    let socketInstance: MockSocket | null = null

    class MockSocket implements WebSocketLike {
      readyState = 0
      onopen: ((ev: unknown) => void) | null = null
      onmessage: ((ev: { data: unknown }) => void) | null = null
      onclose: ((ev: unknown) => void) | null = null
      onerror: ((ev: unknown) => void) | null = null
      closed = false

      constructor(readonly url: string) {
        socketInstance = this
      }

      send(data: string): void {
        sent.push(data)
      }

      close(): void {
        this.closed = true
        this.readyState = 3
        this.onclose?.({})
      }

      openNow(): void {
        this.readyState = 1
        this.onopen?.({})
      }

      emit(payload: unknown): void {
        this.onmessage?.({ data: JSON.stringify(payload) })
      }
    }

    const corten = init({
      url: 'https://api.corten.dev',
      apiKey: 'corten_k',
      storage: new MemoryStorage(),
      WebSocket: MockSocket,
    })

    const received: unknown[] = []
    const presence: unknown[] = []

    const unsubDocs = corten.realtime.subscribe('todos', ev => received.push(ev))
    const unsubPres = corten.realtime.onPresence(ev => presence.push(ev))

    expect(socketInstance).not.toBeNull()
    expect(socketInstance!.url).toBe('wss://api.corten.dev/v1/realtime?token=corten_k')

    socketInstance!.openNow()
    expect(sent).toEqual([JSON.stringify({ type: 'subscribe', collection: 'todos' })])

    socketInstance!.emit({ type: 'event', collection: 'todos', op: 'created', doc: { id: '1' } })
    socketInstance!.emit({ type: 'presence', user_id: 'u-2', online: true })

    expect(received).toHaveLength(1)
    expect(presence).toEqual([{ type: 'presence', user_id: 'u-2', online: true }])

    unsubDocs()
    expect(sent).toContain(JSON.stringify({ type: 'unsubscribe', collection: 'todos' }))
    expect(socketInstance!.closed).toBe(false) // presence listener still active

    unsubPres()
    expect(socketInstance!.closed).toBe(true)
    expect(corten.realtime.status).toBe('disconnected')
  })

  it('throws CortenError when user session is missing on user-only endpoint', async () => {
    const corten = init({
      url: 'http://example.test',
      apiKey: 'corten_k',
      storage: new MemoryStorage(),
      fetch: vi.fn<typeof fetch>(),
    })
    await expect(corten.auth.sessions()).rejects.toBeInstanceOf(CortenError)
  })
})
