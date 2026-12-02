import type { AuthProvider } from './http.js'
import type {
  PresenceEvent,
  RealtimeEvent,
  ServerMessage,
  Unsubscribe,
  WebSocketConstructor,
  WebSocketLike,
} from './types.js'

const WS_OPEN = 1

export type RealtimeStatus = 'disconnected' | 'connecting' | 'connected'

export class RealtimeModule {
  private ws: WebSocketLike | null = null
  private _status: RealtimeStatus = 'disconnected'
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  private reconnectAttempt = 0
  private manuallyClosed = false

  private readonly channelListeners = new Map<string, Set<(ev: RealtimeEvent<unknown>) => void>>()
  private readonly presenceListeners = new Set<(ev: PresenceEvent) => void>()

  constructor(
    private readonly baseUrl: string,
    private readonly auth: AuthProvider,
    private readonly WebSocketImpl?: WebSocketConstructor,
  ) {}

  get status(): RealtimeStatus {
    return this._status
  }

  private wsUrl(token: string): string {
    const wsBase = this.baseUrl.replace(/^http(s?):\/\//, 'ws$1://').replace(/\/+$/, '')
    return `${wsBase}/v1/realtime?token=${encodeURIComponent(token)}`
  }

  private hasActiveListeners(): boolean {
    return this.channelListeners.size > 0 || this.presenceListeners.size > 0
  }

  private resolveWebSocketCtor(): WebSocketConstructor {
    const ctor = this.WebSocketImpl
      ?? (globalThis as { WebSocket?: WebSocketConstructor }).WebSocket
    if (!ctor) {
      throw new Error('No WebSocket implementation found — pass `WebSocket` in CortenConfig.')
    }
    return ctor
  }

  /** Établit la connexion si elle ne l'est pas déjà. */
  connect(): void {
    if (this.ws && (this._status === 'connected' || this._status === 'connecting')) {
      return
    }

    const token = this.auth.getAccessToken() ?? this.auth.getApiKey()
    if (!token) {
      throw new Error('Cannot connect to realtime: no user session or apiKey available.')
    }

    this.manuallyClosed = false
    this._status = 'connecting'

    const WsCtor = this.resolveWebSocketCtor()
    const socket = new WsCtor(this.wsUrl(token))
    this.ws = socket

    socket.onopen = () => {
      this._status = 'connected'
      this.reconnectAttempt = 0
      // Ré-abonne tous les canaux actifs après connexion / reconnexion.
      for (const collection of this.channelListeners.keys()) {
        this.sendRaw({ type: 'subscribe', collection })
      }
    }

    socket.onmessage = (ev) => {
      const text = typeof ev.data === 'string' ? ev.data : String(ev.data)
      let msg: ServerMessage
      try {
        msg = JSON.parse(text) as ServerMessage
      }
      catch {
        return
      }

      if (msg.type === 'event') {
        const listeners = this.channelListeners.get(msg.collection)
        if (!listeners) return
        for (const cb of listeners) {
          try {
            cb(msg)
          }
          catch {
            // Ne jamais interrompre les autres abonnés.
          }
        }
      }
      else if (msg.type === 'presence') {
        for (const cb of this.presenceListeners) {
          try {
            cb(msg)
          }
          catch {
            // Idem.
          }
        }
      }
    }

    socket.onclose = () => {
      if (this.ws === socket) {
        this.ws = null
      }
      this._status = 'disconnected'
      if (!this.manuallyClosed && this.hasActiveListeners()) {
        this.scheduleReconnect()
      }
    }

    socket.onerror = () => {
      // `onclose` suit et gère le backoff.
    }
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer) return
    const delayMs = Math.min(1000 * 2 ** this.reconnectAttempt, 30_000)
    this.reconnectAttempt += 1

    this.reconnectTimer = setTimeout(async () => {
      this.reconnectTimer = null
      if (this.manuallyClosed || !this.hasActiveListeners()) return
      // Si la session utilisateur a expiré pendant la coupure, rafraîchir avant de reconnecter.
      if (this.auth.canAutoRefresh()) {
        await this.auth.refreshTokens()
      }
      if (this.auth.getAccessToken() || this.auth.getApiKey()) {
        this.connect()
      }
    }, delayMs)
  }

  private sendRaw(payload: object): void {
    if (this.ws && this.ws.readyState === WS_OPEN) {
      this.ws.send(JSON.stringify(payload))
    }
  }

  subscribe<T = Record<string, unknown>>(
    collection: string,
    onEvent: (event: RealtimeEvent<T>) => void,
  ): Unsubscribe {
    let set = this.channelListeners.get(collection)
    const isFirstForChannel = !set
    if (!set) {
      set = new Set()
      this.channelListeners.set(collection, set)
    }
    const wrapped = onEvent as (ev: RealtimeEvent<unknown>) => void
    set.add(wrapped)

    if (!this.ws) {
      this.connect()
    }
    else if (isFirstForChannel && this._status === 'connected') {
      this.sendRaw({ type: 'subscribe', collection })
    }

    return () => {
      const current = this.channelListeners.get(collection)
      if (!current) return
      current.delete(wrapped)
      if (current.size === 0) {
        this.channelListeners.delete(collection)
        this.sendRaw({ type: 'unsubscribe', collection })
      }
      if (!this.hasActiveListeners()) {
        this.disconnect()
      }
    }
  }

  onPresence(listener: (event: PresenceEvent) => void): Unsubscribe {
    this.presenceListeners.add(listener)
    if (!this.ws) {
      this.connect()
    }
    return () => {
      this.presenceListeners.delete(listener)
      if (!this.hasActiveListeners()) {
        this.disconnect()
      }
    }
  }

  disconnect(): void {
    this.manuallyClosed = true
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
    }
    if (this.ws) {
      try {
        this.ws.close(1000, 'client disconnect')
      }
      catch {
        // Socket déjà fermée.
      }
      this.ws = null
    }
    this._status = 'disconnected'
  }
}
