// Types publics de @corten/sdk — alignés 1:1 avec crates/corten-core/src/lib.rs.

export type FetchLike = typeof fetch

export interface WebSocketLike {
  readonly readyState: number
  onopen: ((ev: unknown) => void) | null
  onmessage: ((ev: { data: unknown }) => void) | null
  onclose: ((ev: unknown) => void) | null
  onerror: ((ev: unknown) => void) | null
  send(data: string): void
  close(code?: number, reason?: string): void
}

export type WebSocketConstructor = new (url: string) => WebSocketLike

export interface SessionStorageAdapter {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

export interface CortenConfig {
  /** URL de base du serveur Corten (ex. "http://localhost:8080" ou "https://api.corten.dev"). */
  url: string
  /** Clé projet (`corten_…`) — utilisée pour l'auth (/v1/auth/*) et les appels serveur-à-serveur. */
  apiKey?: string
  /** Rafraîchissement automatique du JWT sur 401 (défaut : true). */
  autoRefresh?: boolean
  /** Persistance des tokens (défaut : localStorage navigateur ou mémoire en Node). */
  storage?: SessionStorageAdapter
  /** Préfixe des clés dans le storage (défaut : "corten"). */
  storageKey?: string
  /** Implémentation `fetch` personnalisée (tests / environnements non standard). */
  fetch?: FetchLike
  /** Constructeur `WebSocket` personnalisé (tests / Node < 22). */
  WebSocket?: WebSocketConstructor
}

// ---------------------------------------------------------------------------
// AUTH
// ---------------------------------------------------------------------------

export interface DeviceMetadata {
  device_name?: string
  platform?: string
}

export interface TokenPair {
  access_token: string
  refresh_token: string
  expires_in: number
  user_id: string
}

export interface SessionDto {
  id: string
  device_name: string | null
  platform: string | null
  created_at: string
  last_used_at: string | null
}

export type AuthChangeEvent = 'SIGNED_IN' | 'TOKEN_REFRESHED' | 'SIGNED_OUT'
export type AuthStateListener = (event: AuthChangeEvent, session: TokenPair | null) => void

// ---------------------------------------------------------------------------
// DATA
// ---------------------------------------------------------------------------

export type JsonValue =
  | string
  | number
  | boolean
  | null
  | JsonValue[]
  | { [key: string]: JsonValue }

export type JsonObject = Record<string, unknown>

export interface Document<T = JsonObject> {
  id: string
  collection: string
  data: T
  owner_id: string | null
  created_at: string
  updated_at: string
}

export type WhereOperator = '==' | 'in' | '<' | '<=' | '>' | '>=' | 'contains'

export interface WhereFilter {
  field: string
  op: WhereOperator
  value: string | number | boolean | Array<string | number>
}

export type SortDirection = 'asc' | 'desc'

export interface QueryOptions {
  filters?: WhereFilter[]
  sort?: { field: string; direction?: SortDirection }
  limit?: number
  offset?: number
}

// ---------------------------------------------------------------------------
// REALTIME
// ---------------------------------------------------------------------------

export type DocEventOp = 'created' | 'updated' | 'deleted' | 'message' | 'receipt'

export interface RealtimeEvent<T = JsonObject> {
  type: 'event'
  collection: string
  op: DocEventOp | string
  doc: T
}

export interface PresenceEvent {
  type: 'presence'
  user_id: string
  online: boolean
}

export type ServerMessage =
  | { type: 'subscribed'; collection: string }
  | { type: 'unsubscribed'; collection: string }
  | RealtimeEvent<unknown>
  | PresenceEvent

export type Unsubscribe = () => void

// ---------------------------------------------------------------------------
// MESSAGING
// ---------------------------------------------------------------------------

export interface Conversation {
  id: string
  participants: string[]
  created_at: string
}

export interface Message<T = JsonObject> {
  id: string
  conversation_id: string
  sender_id: string
  data: T
  created_at: string
}

export interface Receipt {
  message_id: string
  user_id: string
  delivered_at: string | null
  read_at: string | null
}

export interface PresenceEntry {
  user_id: string
  online: boolean
}

export interface ReceiptEventPayload {
  user_id: string
  marked: number
  read_at: string
}

// ---------------------------------------------------------------------------
// PUSH (édition cloud / Enterprise)
// ---------------------------------------------------------------------------

export type PushPlatform = 'ios' | 'android' | 'web'

export interface RegisterDeviceRequest {
  platform: PushPlatform
  /** Token natif APNs / FCM (requis si platform !== 'web'). */
  token?: string
  /** Endpoint Web Push (requis si platform === 'web'). */
  endpoint?: string
  /** Clés Web Push `{ p256dh, auth }` (requis si platform === 'web'). */
  keys?: { p256dh: string; auth: string }
  /** Bundle ID mobile ou origin web. */
  app_id?: string
}

export interface SendPushRequest {
  user_ids: string[]
  title: string
  body: string
  data?: JsonObject
}

// ---------------------------------------------------------------------------
// STORAGE
// ---------------------------------------------------------------------------

export interface UploadResult {
  file_id: string
  name: string
  size_bytes: number
  signed_url: string
}
