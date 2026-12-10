import { AuthModule } from './auth.js'
import { CronModule } from './cron.js'
import { WebhooksModule } from './webhooks.js'
import { DataModule } from './data.js'
import { FunctionsModule } from './functions.js'
import { HttpTransport } from './http.js'
import { InAppModule } from './inapp.js'
import { MessagingModule } from './messaging.js'
import { PushModule } from './push.js'
import { RealtimeModule } from './realtime.js'
import { StorageModule } from './storage.js'
import { defaultStorage } from './storage-adapter.js'
import type { CortenConfig } from './types.js'

export class CortenClient {
  readonly auth: AuthModule
  readonly db: DataModule
  readonly realtime: RealtimeModule
  readonly messaging: MessagingModule
  readonly push: PushModule
  readonly storage: StorageModule
  readonly cron: CronModule
  /** Webhooks sortants signés HMAC (console). */
  readonly webhooks: WebhooksModule
  /** Messages in-app (console + data-plane). */
  readonly inapp: InAppModule
  readonly functions: FunctionsModule

  private readonly http: HttpTransport

  constructor(config: CortenConfig) {
    if (!config.url) {
      throw new Error('CortenConfig.url is required')
    }

    const storage = config.storage ?? defaultStorage()
    const storagePrefix = config.storageKey ?? 'corten'
    const autoRefresh = config.autoRefresh ?? true

    this.http = new HttpTransport(config.url, config.fetch)
    this.auth = new AuthModule(this.http, config.apiKey, autoRefresh, storage, storagePrefix)
    this.http.setAuthProvider(this.auth)

    this.realtime = new RealtimeModule(config.url, this.auth, config.WebSocket)
    this.db = new DataModule(this.http, this.realtime)
    this.messaging = new MessagingModule(this.http, this.realtime)
    this.push = new PushModule(this.http)
    this.storage = new StorageModule(this.http)
    this.cron = new CronModule(this.http, () => this.consoleJwt)
    this.webhooks = new WebhooksModule(this.http, () => this.consoleJwt)
    this.inapp = new InAppModule(this.http, () => this.consoleJwt)
    this.functions = new FunctionsModule(this.http, () => this.consoleJwt)
  }

  /**
   * JWT Console (niveau 1 : compte développeur) — requis par les modules
   * `cron` et `functions` (routes `/console/*`). À définir après un appel
   * à `/console/auth/login` (ou via votre propre flux console).
   */
  setConsoleToken(token: string | null): void {
    this.consoleJwt = token
  }

  private consoleJwt: string | null = null

  /** Vérifie la disponibilité du serveur (`GET /healthz`). */
  async healthz(): Promise<string> {
    const buf = await this.http.request<ArrayBuffer>({
      method: 'GET',
      path: '/healthz',
      auth: 'none',
      rawResponse: true,
    })
    return new TextDecoder().decode(buf).trim()
  }

  /** Ferme la connexion WebSocket temps réel active. */
  disconnect(): void {
    this.realtime.disconnect()
  }
}

/** Point d'entrée ergonomique conforme au cahier des charges (`init({ url, apiKey })`). */
export function init(config: CortenConfig): CortenClient {
  return new CortenClient(config)
}

export { CortenError } from './errors.js'
export { MemoryStorage, defaultStorage } from './storage-adapter.js'
export { AuthModule } from './auth.js'
export { DataModule, CollectionRef, CollectionQuery, buildDocsQueryString } from './data.js'
export { RealtimeModule } from './realtime.js'
export type { RealtimeStatus } from './realtime.js'
export { MessagingModule } from './messaging.js'
export { PushModule, cleanVapidPublicKey, vapidKeyToUint8Array } from './push.js'
export { StorageModule } from './storage.js'
export { CronModule } from './cron.js'
export { WebhooksModule } from './webhooks.js'
export { InAppModule } from './inapp.js'
export type { InAppMessage, InAppCampaign, CreateInAppCampaignInput } from './inapp.js'
export type {
  WebhookEndpoint,
  WebhookDelivery,
  WebhookSecret,
  CreateWebhookInput,
} from './webhooks.js'
export type {
  CronJob,
  CronRun,
  CronTargetType,
  CreateCronJobInput,
  UpdateCronJobInput,
} from './cron.js'
export { FunctionsModule } from './functions.js'
export type {
  EdgeFunction,
  InvokeFunctionResult,
  DeployFunctionInput,
} from './functions.js'
export type * from './types.js'
