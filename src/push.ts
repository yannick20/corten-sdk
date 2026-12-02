import type { HttpTransport } from './http.js'
import type { RegisterDeviceRequest, SendPushRequest } from './types.js'

/**
 * Nettoie une clé publique VAPID (espaces, retours à la ligne, guillemets)
 * et vérifie qu'elle se décode en 65 octets (point P-256 non compressé).
 */
export function cleanVapidPublicKey(raw: string): string {
  const cleaned = raw.replace(/["'\s]/g, '')
  if (!/^[A-Za-z0-9_-]+$/.test(cleaned)) {
    throw new Error('Invalid VAPID public key format (expected base64url)')
  }
  let bytes: Uint8Array
  try {
    bytes = vapidKeyToUint8Array(cleaned)
  }
  catch {
    throw new Error('Invalid VAPID public key (base64url decode failed)')
  }
  if (bytes.length !== 65) {
    throw new Error(`Invalid VAPID public key length: expected 65 bytes, got ${bytes.length}`)
  }
  return cleaned
}

/** Convertit une clé VAPID base64url en `Uint8Array` pour `pushManager.subscribe`. */
export function vapidKeyToUint8Array(base64Url: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64Url.length % 4)) % 4)
  const base64 = (base64Url + padding).replace(/-/g, '+').replace(/_/g, '/')
  const binary = atob(base64)
  const buffer = new ArrayBuffer(binary.length)
  const out = new Uint8Array(buffer)
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i)
  }
  return out
}

export class PushModule {
  constructor(private readonly http: HttpTransport) {}

  /** Enregistre (ou met à jour) un appareil push (iOS, Android ou Web). JWT utilisateur requis. */
  async register(device: RegisterDeviceRequest): Promise<void> {
    await this.http.request<void>({
      method: 'POST',
      path: '/v1/devices',
      auth: 'user',
      body: device,
    })
  }

  /**
   * Helper navigateur complet pour Web Push :
   *   1. Nettoie et valide la clé publique VAPID (65 octets)
   *   2. Désabonne automatiquement un abonnement existant s'il utilisait une autre clé VAPID
   *   3. Souscrit via `registration.pushManager.subscribe`
   *   4. Enregistre l'abonnement côté Corten (`POST /v1/devices`)
   */
  async registerWebPush(
    registration: ServiceWorkerRegistration,
    vapidPublicKey: string,
    appId?: string,
  ): Promise<PushSubscription> {
    const cleanKey = cleanVapidPublicKey(vapidPublicKey)
    const applicationServerKey = vapidKeyToUint8Array(cleanKey)

    const existing = await registration.pushManager.getSubscription()
    if (existing) {
      const existingKey = existing.options.applicationServerKey
        ? new Uint8Array(existing.options.applicationServerKey)
        : null
      const sameKey = existingKey !== null
        && existingKey.length === applicationServerKey.length
        && existingKey.every((b, i) => b === applicationServerKey[i])
      if (!sameKey) {
        await existing.unsubscribe()
      }
    }

    const subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey,
    })

    const subJson = subscription.toJSON()
    if (!subJson.endpoint || !subJson.keys?.p256dh || !subJson.keys?.auth) {
      throw new Error('Browser PushSubscription is missing endpoint or encryption keys')
    }

    await this.register({
      platform: 'web',
      endpoint: subJson.endpoint,
      keys: {
        p256dh: subJson.keys.p256dh,
        auth: subJson.keys.auth,
      },
      app_id: appId ?? (typeof location !== 'undefined' ? location.origin : undefined),
    })

    return subscription
  }

  /** Désenregistre un appareil de l'utilisateur connecté (`DELETE /v1/devices/{id}`). */
  async unregister(deviceId: string): Promise<void> {
    await this.http.request<void>({
      method: 'DELETE',
      path: `/v1/devices/${encodeURIComponent(deviceId)}`,
      auth: 'user',
    })
  }

  /**
   * Dépose des notifications push pour les utilisateurs ciblés (`POST /v1/push`).
   * Utilisation typique : backend applicatif avec `apiKey` (édition cloud / Enterprise).
   */
  async send(req: SendPushRequest): Promise<void> {
    await this.http.request<void>({
      method: 'POST',
      path: '/v1/push',
      auth: 'auto',
      body: {
        user_ids: req.user_ids,
        title: req.title,
        body: req.body,
        data: req.data ?? {},
      },
    })
  }
}
