import { execFileSync } from 'node:child_process'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { init, MemoryStorage } from '../src/index.js'
import type { CortenClient, Document } from '../src/index.js'

const BASE_URL = process.env.CORTEN_URL || 'http://localhost:8080'

let developerId: string | null = null
let apiKey = process.env.CORTEN_TEST_API_KEY || ''

async function waitFor<T>(fn: () => T | undefined, timeoutMs = 4000): Promise<T> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const res = fn()
    if (res !== undefined) return res
    await new Promise(r => setTimeout(r, 40))
  }
  throw new Error(`Timed out after ${timeoutMs}ms`)
}

beforeAll(async () => {
  // Vérifie que corten-server tourne bien.
  const health = await fetch(`${BASE_URL}/healthz`)
  if (!health.ok) {
    throw new Error(`corten-server not healthy at ${BASE_URL}/healthz`)
  }

  if (!apiKey) {
    // Crée un développeur + projet éphémère pour le test e2e, nettoyé dans afterAll.
    const email = `sdk-e2e-${Date.now()}@test.local`
    const password = 'SdkPassword123!'

    const signup = await fetch(`${BASE_URL}/console/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, name: 'SDK E2E' }),
    })
    expect(signup.status).toBe(201)

    // Active le compte développeur dans le Postgres local Docker.
    developerId = execFileSync(
      'docker',
      [
        'exec',
        'corten-postgres',
        'psql',
        '-U',
        'corten',
        '-d',
        'corten',
        '-t',
        '-A',
        '-c',
        `UPDATE developers SET status = 'active', verify_compte = true WHERE email = '${email}' RETURNING id;`,
      ],
      { encoding: 'utf8' },
    )
      .split('\n')[0]!
      .trim()

    const login = await fetch(`${BASE_URL}/console/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, device_name: 'sdk-e2e', platform: 'node' }),
    })
    expect(login.status).toBe(200)
    const loginJson = (await login.json()) as { data: { access_token: string } }
    const consoleJwt = loginJson.data.access_token

    const proj = await fetch(`${BASE_URL}/console/projects`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${consoleJwt}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ name: 'sdk-e2e-project' }),
    })
    expect(proj.status).toBe(201)
    const projJson = (await proj.json()) as { data: { api_key: string } }
    apiKey = projJson.data.api_key
  }
})

afterAll(() => {
  if (developerId) {
    try {
      execFileSync('docker', [
        'exec',
        'corten-postgres',
        'psql',
        '-U',
        'corten',
        '-d',
        'corten',
        '-c',
        `DELETE FROM developers WHERE id = '${developerId}';`,
      ])
    }
    catch {
      // Best-effort cleanup.
    }
  }
})

describe('@corten/sdk e2e against live corten-server', () => {
  const newClient = (): CortenClient =>
    init({
      url: BASE_URL,
      apiKey,
      storage: new MemoryStorage(),
    })

  it('exercises auth, db CRUD + queries + onSnapshot realtime, messaging + receipts + presence, storage and push', async () => {
    const alice = newClient()
    const bob = newClient()
    const serverClient = newClient()

    // 1. Healthz
    expect(await alice.healthz()).toBe('ok')

    // 2. Auth : signup, sessions, refresh rotation
    const aliceTokens = await alice.auth.signup(`alice-${Date.now()}@sdk.test`, 'AlicePass123!')
    const bobTokens = await bob.auth.signup(`bob-${Date.now()}@sdk.test`, 'BobPass123!')
    expect(aliceTokens.access_token).toBeTruthy()
    expect(bobTokens.user_id).toBeTruthy()

    const refreshed = await alice.auth.refresh({ device_name: 'vitest', platform: 'node' })
    expect(refreshed.refresh_token).not.toBe(aliceTokens.refresh_token)

    const sessions = await alice.auth.sessions()
    expect(sessions.length).toBeGreaterThanOrEqual(1)

    // 3. DATA : CRUD + query builder + onSnapshot temps réel
    interface Todo {
      text: string
      done: boolean
      priority: number
    }

    const todos = alice.db.collection<Todo>('todos')
    const snapshots: Document<Todo>[][] = []
    const unsubSnap = todos.onSnapshot(docs => snapshots.push(docs))

    // Attend la connexion WS + premier snapshot
    await waitFor(() => (snapshots.length >= 1 ? true : undefined))

    const created = await todos.add({ text: 'Write Corten SDK', done: false, priority: 5 })
    expect(created.data.text).toBe('Write Corten SDK')

    // L'événement temps réel arrive via WebSocket dans onSnapshot !
    await waitFor(() =>
      snapshots.some(list => list.some(d => d.id === created.id)) ? true : undefined,
    )

    const fetched = await todos.get(created.id)
    expect(fetched.data.priority).toBe(5)

    // Requête avancée (where + orderBy + limit)
    const queried = await todos
      .where('priority', '>=', 4)
      .where('text', 'contains', 'Corten')
      .orderBy('created_at', 'desc')
      .limit(10)
      .get()
    expect(queried.some(d => d.id === created.id)).toBe(true)

    const updated = await todos.update(created.id, {
      text: 'Ship Corten SDK',
      done: true,
      priority: 5,
    })
    expect(updated.data.done).toBe(true)

    await todos.delete(created.id)
    await waitFor(() =>
      snapshots.at(-1)?.every(d => d.id !== created.id) ? true : undefined,
    )
    unsubSnap()

    // 4. MESSAGING + RECEIPTS + PRESENCE
    const conv = await alice.messaging.createConversation([bobTokens.user_id])
    expect(conv.participants).toContain(aliceTokens.user_id)
    expect(conv.participants).toContain(bobTokens.user_id)

    const liveMessages: string[] = []
    const liveReceipts: string[] = []

    const unsubBobConv = bob.messaging.subscribeConversation<{ text: string }>(conv.id, {
      onMessage: m => liveMessages.push(m.data.text),
    })
    const unsubAliceConv = alice.messaging.subscribeConversation<{ text: string }>(conv.id, {
      onReceipt: r => liveReceipts.push(r.user_id),
    })

    // Laisse aux deux sockets le temps de terminer le handshake + subscribe
    await waitFor(() =>
      alice.realtime.status === 'connected' && bob.realtime.status === 'connected'
        ? true
        : undefined,
    )
    await new Promise(r => setTimeout(r, 150))

    // Présence : Alice et Bob sont en ligne !
    const pres = await alice.messaging.presence([aliceTokens.user_id, bobTokens.user_id])
    expect(pres.every(p => p.online)).toBe(true)

    // Envoi d'un message d'Alice → Bob le reçoit en temps réel
    const sent = await alice.messaging.sendMessage(conv.id, { text: 'Hello from @corten/sdk!' })
    expect(sent.data.text).toBe('Hello from @corten/sdk!')
    await waitFor(() => (liveMessages.includes('Hello from @corten/sdk!') ? true : undefined))

    // Bob marque la conversation lue → Alice reçoit l'événement receipt + GET /receipts
    await bob.messaging.markRead(conv.id)
    await waitFor(() => (liveReceipts.includes(bobTokens.user_id) ? true : undefined))

    const receipts = await alice.messaging.listReceipts(conv.id)
    expect(receipts.some(r => r.user_id === bobTokens.user_id && r.read_at !== null)).toBe(true)

    unsubBobConv()
    unsubAliceConv()

    // 5. STORAGE : upload chiffré → download déchiffré → URL signée → suppression
    const payload = new TextEncoder().encode('Corten encrypted file content via @corten/sdk')
    const uploaded = await alice.storage.upload(payload, 'hello.txt', 'text/plain')
    expect(uploaded.size_bytes).toBe(payload.byteLength)

    const downloaded = await alice.storage.download(uploaded.file_id)
    expect(new TextDecoder().decode(downloaded)).toBe('Corten encrypted file content via @corten/sdk')

    // Extraction du token HMAC depuis signed_url
    const signedToken = new URL(alice.storage.resolveSignedUrl(uploaded.signed_url)).searchParams.get('token')!
    const downloadedSigned = await alice.storage.download(uploaded.file_id, signedToken)
    expect(new TextDecoder().decode(downloadedSigned)).toBe('Corten encrypted file content via @corten/sdk')

    await alice.storage.delete(uploaded.file_id)

    // 6. PUSH : enregistrement device + envoi serveur (apiKey)
    await alice.push.register({
      platform: 'android',
      token: 'fake-fcm-token-for-sdk-e2e',
      app_id: 'dev.corten.sdk.e2e',
    })
    await serverClient.push.send({
      user_ids: [aliceTokens.user_id],
      title: 'SDK E2E',
      body: 'Queued via @corten/sdk',
    })

    // 7. Logout + disconnect propre
    await alice.auth.logout()
    await bob.auth.logout()
    expect(alice.auth.getSession()).toBeNull()
    alice.disconnect()
    bob.disconnect()
  })
})
