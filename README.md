# `@corten/sdk`

Official TypeScript/JavaScript SDK for [Corten](https://github.com/yannick20/corten-backend) — real-time BaaS forged in Rust.

- **Zero runtime dependencies** (uses standard `fetch`, `FormData`, `WebSocket`)
- **Works everywhere**: Browser, Node 20+, Bun, Deno, Edge runtimes
- **ESM + CJS + full TypeScript types**
- **Transparent JWT auto-refresh** on `401` (with concurrent-request mutex)
- **Multiplexed WebSocket realtime** with exponential backoff & auto re-subscribe

## Installation

```bash
npm install @corten/sdk
# or
pnpm add @corten/sdk
```

## Quickstart

```ts
import { init } from '@corten/sdk'

const corten = init({
  url: 'http://localhost:8080',
  apiKey: 'corten_your_project_key',
})

// 1. Auth
await corten.auth.signup('alice@example.com', 'SuperSecret123!')

// 2. Documents (JSONB) + chainable queries
const todo = await corten.db.collection<{ text: string; done: boolean }>('todos').add({
  text: 'Try Corten SDK',
  done: false,
})

const pending = await corten.db
  .collection<{ text: string; done: boolean }>('todos')
  .where('done', '==', false)
  .orderBy('created_at', 'desc')
  .limit(20)
  .get()

// 3. Real-time snapshot (initial load + live WebSocket updates)
const unsubscribe = corten.db.collection<{ text: string; done: boolean }>('todos').onSnapshot((docs) => {
  console.log('Live todos:', docs)
})

// 4. Messaging, receipts & presence
const conv = await corten.messaging.createConversation([bobUserId])
await corten.messaging.sendMessage(conv.id, { text: 'Hello!' })
await corten.messaging.markRead(conv.id)
const online = await corten.messaging.presence([bobUserId])

// 5. Encrypted storage
const uploaded = await corten.storage.upload(new Uint8Array([1, 2, 3]), 'hello.bin')
const bytes = await corten.storage.download(uploaded.file_id)

// 6. Push notifications (Cloud / Enterprise edition)
await corten.push.register({ platform: 'ios', token: '<apns-token>', app_id: 'com.example.app' })
// In browsers with a Service Worker:
// await corten.push.registerWebPush(swRegistration, vapidPublicKey)

unsubscribe()
corten.disconnect()
```

## Modules

- `corten.auth` — `signup`, `login`, `refresh`, `logout`, `logoutAll`, `sessions`, `revokeSession`, `changePassword`, `forgotPassword`, `resetPassword`, `loginWithGoogle`, `loginWithApple`, `loginWithGitHub`, `onAuthStateChange`
- `corten.db` — `collection(name)` → `add`, `get`, `list`, `update`, `delete`, `where` (`==`, `in`, `<`, `<=`, `>`, `>=`, `contains`), `orderBy`, `limit`, `offset`, `onSnapshot`, `onEvent`
- `corten.realtime` — `subscribe`, `onPresence`, `connect`, `disconnect`, `status`
- `corten.messaging` — `createConversation`, `listConversations`, `sendMessage`, `listMessages`, `markRead`, `listReceipts`, `presence`, `subscribeConversation`, `onPresence`
- `corten.push` — `register`, `registerWebPush`, `unregister`, `send`
- `corten.storage` — `upload`, `download`, `resolveSignedUrl`, `delete`

## Development

```bash
pnpm install
pnpm typecheck
pnpm test       # unit tests (no server required)
pnpm test:e2e   # integration tests against a running corten-server on localhost:8080
pnpm build      # outputs ESM, CJS and .d.ts in dist/
```

## License

Apache-2.0
