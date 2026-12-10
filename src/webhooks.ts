import { CortenError } from './errors.js'
import type { HttpTransport } from './http.js'

/** Endpoint webhook sortant : POST signé HMAC-SHA256 à chaque événement data. */
export interface WebhookEndpoint {
  id: string
  url: string
  /** Filtre d'événements : ["collection:event", "collection:*"] ou ["*"]. */
  events: string[]
  active: boolean
  created_at: string
}

/** Livraison d'un webhook (historique console, 30 dernières). */
export interface WebhookDelivery {
  id: string
  event: string
  status: 'pending' | 'delivered' | 'failed'
  attempts: number
  last_status_code: number | null
  last_error: string | null
  created_at: string
  delivered_at: string | null
}

export interface CreateWebhookInput {
  /** URL publique https du récepteur (http limité à 127.0.0.1/localhost en dev). */
  url: string
  /** Événements : "collection:event", "collection:*" ou "*". */
  events: string[]
}

export interface WebhookSecret {
  id: string
  /** Secret HMAC — retourné UNE fois (création/rotation), stocké chiffré. */
  secret: string
}

/**
 * Module WEBHOOKS sortants — POST signés vers votre infrastructure à chaque
 * événement data. Routes Console (JWT développeur via `setConsoleToken`).
 *
 * Vérification côté récepteur : `X-Corten-Signature: t=<unix>,v1=HMAC-SHA256(secret, "<t>.<body>")`.
 */
export class WebhooksModule {
  constructor(
    private readonly http: HttpTransport,
    private readonly consoleToken: () => string | null,
  ) {}

  /** En-têtes d'authentification Console (JWT développeur — niveau 1). */
  private consoleHeaders(): Record<string, string> {
    const token = this.consoleToken()
    if (!token) {
      throw new CortenError(
        401,
        'unauthorized',
        'Console JWT required — call corten.setConsoleToken() after console login',
      )
    }
    return { Authorization: `Bearer ${token}` }
  }

  /** GET /console/webhooks?project={id} — liste des endpoints du projet. */
  async list(projectId: string): Promise<WebhookEndpoint[]> {
    return this.http.request<WebhookEndpoint[]>({
      method: 'GET',
      path: `/console/webhooks?project=${encodeURIComponent(projectId)}`,
      auth: 'none',
      headers: this.consoleHeaders(),
    })
  }

  /** POST /console/webhooks?project={id} — crée un endpoint (secret retourné une fois). */
  async create(projectId: string, input: CreateWebhookInput): Promise<WebhookSecret> {
    return this.http.request<WebhookSecret>({
      method: 'POST',
      path: `/console/webhooks?project=${encodeURIComponent(projectId)}`,
      auth: 'none',
      headers: this.consoleHeaders(),
      body: input,
    })
  }

  /** DELETE /console/webhooks/{id}?project={id} — supprime un endpoint. */
  async delete(projectId: string, endpointId: string): Promise<void> {
    await this.http.request<void>({
      method: 'DELETE',
      path: `/console/webhooks/${endpointId}?project=${encodeURIComponent(projectId)}`,
      auth: 'none',
      headers: this.consoleHeaders(),
    })
  }

  /** GET /console/webhooks/{id}/deliveries?project={id} — 30 dernières livraisons. */
  async deliveries(projectId: string, endpointId: string): Promise<WebhookDelivery[]> {
    return this.http.request<WebhookDelivery[]>({
      method: 'GET',
      path: `/console/webhooks/${endpointId}/deliveries?project=${encodeURIComponent(projectId)}`,
      auth: 'none',
      headers: this.consoleHeaders(),
    })
  }

  /** POST /console/webhooks/{id}/rotate?project={id} — rotation du secret (retourné une fois). */
  async rotateSecret(projectId: string, endpointId: string): Promise<WebhookSecret> {
    return this.http.request<WebhookSecret>({
      method: 'POST',
      path: `/console/webhooks/${endpointId}/rotate?project=${encodeURIComponent(projectId)}`,
      auth: 'none',
      headers: this.consoleHeaders(),
    })
  }
}
