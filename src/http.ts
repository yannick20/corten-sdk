import { CortenError, parseErrorResponse } from './errors.js'
import type { FetchLike } from './types.js'

export type AuthMode = 'auto' | 'user' | 'apiKey' | 'none'

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE'
  path: string
  body?: unknown
  formData?: FormData
  auth?: AuthMode
  headers?: Record<string, string>
  rawResponse?: boolean
}

export interface AuthProvider {
  getAccessToken(): string | null
  getApiKey(): string | undefined
  canAutoRefresh(): boolean
  refreshTokens(): Promise<boolean>
}

export class HttpTransport {
  readonly baseUrl: string
  private readonly fetchImpl: FetchLike
  private authProvider!: AuthProvider

  constructor(baseUrl: string, fetchImpl?: FetchLike) {
    this.baseUrl = baseUrl.replace(/\/+$/, '')
    const resolved = fetchImpl ?? globalThis.fetch
    if (!resolved) {
      throw new Error('No fetch implementation found — pass `fetch` in CortenConfig.')
    }
    this.fetchImpl = resolved.bind(globalThis)
  }

  setAuthProvider(provider: AuthProvider): void {
    this.authProvider = provider
  }

  private resolveBearer(mode: AuthMode): string | null {
    if (mode === 'none') return null
    if (mode === 'apiKey') {
      const key = this.authProvider.getApiKey()
      if (!key) {
        throw new CortenError(401, 'missing_api_key', 'apiKey is required for this operation')
      }
      return key
    }
    if (mode === 'user') {
      const token = this.authProvider.getAccessToken()
      if (!token) {
        throw new CortenError(401, 'unauthorized', 'User session required — call auth.login() first')
      }
      return token
    }
    // mode === 'auto' : JWT utilisateur si connecté, sinon apiKey (serveur → serveur).
    return this.authProvider.getAccessToken() ?? this.authProvider.getApiKey() ?? null
  }

  async request<T>(opts: RequestOptions, isRetry = false): Promise<T> {
    const mode = opts.auth ?? 'auto'
    const headers: Record<string, string> = { ...(opts.headers ?? {}) }

    const bearer = this.resolveBearer(mode)
    if (bearer) {
      headers.Authorization = `Bearer ${bearer}`
    }

    let body: BodyInit | undefined
    if (opts.formData) {
      body = opts.formData
    }
    else if (opts.body !== undefined) {
      headers['Content-Type'] = 'application/json'
      body = JSON.stringify(opts.body)
    }

    const res = await this.fetchImpl(`${this.baseUrl}${opts.path}`, {
      method: opts.method ?? 'GET',
      headers,
      body,
    })

    // Auto-refresh transparent sur 401 si l'appel utilisait le JWT utilisateur.
    if (
      res.status === 401
      && !isRetry
      && (mode === 'auto' || mode === 'user')
      && this.authProvider.getAccessToken() !== null
      && this.authProvider.canAutoRefresh()
    ) {
      const refreshed = await this.authProvider.refreshTokens()
      if (refreshed) {
        return this.request<T>(opts, true)
      }
    }

    if (!res.ok) {
      throw await parseErrorResponse(res)
    }

    if (opts.rawResponse) {
      return (await res.arrayBuffer()) as unknown as T
    }

    if (res.status === 204 || res.status === 202) {
      return undefined as T
    }

    const text = await res.text()
    if (!text) return undefined as T

    const parsed = JSON.parse(text) as { data?: T } | T
    if (parsed && typeof parsed === 'object' && 'data' in parsed) {
      return (parsed as { data: T }).data
    }
    return parsed as T
  }
}
