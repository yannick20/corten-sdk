import type { HttpTransport } from './http.js'
import type { RealtimeModule } from './realtime.js'
import type {
  Conversation,
  JsonObject,
  Message,
  PresenceEntry,
  PresenceEvent,
  RealtimeEvent,
  Receipt,
  ReceiptEventPayload,
  Unsubscribe,
} from './types.js'

export class MessagingModule {
  constructor(
    private readonly http: HttpTransport,
    private readonly realtime: RealtimeModule,
  ) {}

  async createConversation(participants: string[]): Promise<Conversation> {
    return this.http.request<Conversation>({
      method: 'POST',
      path: '/v1/conversations',
      auth: 'user',
      body: { participants },
    })
  }

  async listConversations(): Promise<Conversation[]> {
    return this.http.request<Conversation[]>({
      method: 'GET',
      path: '/v1/conversations',
      auth: 'user',
    })
  }

  async sendMessage<T = JsonObject>(conversationId: string, data: T): Promise<Message<T>> {
    return this.http.request<Message<T>>({
      method: 'POST',
      path: `/v1/conversations/${encodeURIComponent(conversationId)}/messages`,
      auth: 'user',
      body: { data },
    })
  }

  async listMessages<T = JsonObject>(
    conversationId: string,
    opts?: { limit?: number; before?: string },
  ): Promise<Message<T>[]> {
    const params = new URLSearchParams()
    if (opts?.limit !== undefined) params.set('limit', String(opts.limit))
    if (opts?.before) params.set('before', opts.before)
    const qs = params.toString()
    const suffix = qs ? `?${qs}` : ''
    return this.http.request<Message<T>[]>({
      method: 'GET',
      path: `/v1/conversations/${encodeURIComponent(conversationId)}/messages${suffix}`,
      auth: 'user',
    })
  }

  async markRead(conversationId: string): Promise<void> {
    await this.http.request<void>({
      method: 'POST',
      path: `/v1/conversations/${encodeURIComponent(conversationId)}/read`,
      auth: 'user',
    })
  }

  async listReceipts(conversationId: string): Promise<Receipt[]> {
    return this.http.request<Receipt[]>({
      method: 'GET',
      path: `/v1/conversations/${encodeURIComponent(conversationId)}/receipts`,
      auth: 'user',
    })
  }

  async presence(userIds: string[]): Promise<PresenceEntry[]> {
    const qs = new URLSearchParams({ user_ids: userIds.join(',') }).toString()
    return this.http.request<PresenceEntry[]>({
      method: 'GET',
      path: `/v1/presence?${qs}`,
    })
  }

  /** Écoute les messages et accusés de réception d'une conversation privée (`conv:{id}`). */
  subscribeConversation<T = JsonObject>(
    conversationId: string,
    handlers: {
      onMessage?: (message: Message<T>) => void
      onReceipt?: (receipt: ReceiptEventPayload) => void
      onRawEvent?: (event: RealtimeEvent<unknown>) => void
    },
  ): Unsubscribe {
    return this.realtime.subscribe<unknown>(`conv:${conversationId}`, (ev) => {
      handlers.onRawEvent?.(ev)
      if (ev.op === 'message' && handlers.onMessage) {
        handlers.onMessage(ev.doc as Message<T>)
      }
      else if (ev.op === 'receipt' && handlers.onReceipt) {
        handlers.onReceipt(ev.doc as ReceiptEventPayload)
      }
    })
  }

  onPresence(listener: (event: PresenceEvent) => void): Unsubscribe {
    return this.realtime.onPresence(listener)
  }
}
