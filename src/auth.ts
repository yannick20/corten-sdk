import type { AuthProvider, HttpTransport } from './http.js'
import type {
  AuthChangeEvent,
  AuthStateListener,
  DeviceMetadata,
  SessionDto,
  SessionStorageAdapter,
  TokenPair,
  Unsubscribe,
} from './types.js'

export class AuthModule implements AuthProvider {
  private session: TokenPair | null = null
  private refreshInFlight: Promise<boolean> | null = null
  private readonly listeners = new Set<AuthStateListener>()
  private readonly storageKey: string

  constructor(
    private readonly http: HttpTransport,
    private readonly apiKey: string | undefined,
    private readonly autoRefresh: boolean,
    private readonly storage: SessionStorageAdapter,
    storagePrefix: string,
  ) {
    this.storageKey = `${storagePrefix}:session`
    this.restoreSession()
  }

  private restoreSession(): void {
    const raw = this.storage.getItem(this.storageKey)
    if (!raw) return
    try {
      const parsed = JSON.parse(raw) as Partial<TokenPair>
      if (parsed.access_token && parsed.refresh_token && parsed.user_id) {
        this.session = {
          access_token: parsed.access_token,
          refresh_token: parsed.refresh_token,
          expires_in: parsed.expires_in ?? 900,
          user_id: parsed.user_id,
        }
      }
    }
    catch {
      this.storage.removeItem(this.storageKey)
    }
  }

  private persist(session: TokenPair | null, event: AuthChangeEvent): void {
    this.session = session
    if (session) {
      this.storage.setItem(this.storageKey, JSON.stringify(session))
    }
    else {
      this.storage.removeItem(this.storageKey)
    }
    for (const listener of this.listeners) {
      try {
        listener(event, session)
      }
      catch {
        // Un listener applicatif ne doit jamais casser le flux d'auth.
      }
    }
  }

  // --- AuthProvider (utilisé par HttpTransport et RealtimeModule) ---

  getAccessToken(): string | null {
    return this.session?.access_token ?? null
  }

  getApiKey(): string | undefined {
    return this.apiKey
  }

  canAutoRefresh(): boolean {
    return this.autoRefresh && Boolean(this.session?.refresh_token) && Boolean(this.apiKey)
  }

  /** Rafraîchit avec déduplication : plusieurs 401 simultanés ne déclenchent qu'un seul refresh. */
  async refreshTokens(device?: DeviceMetadata): Promise<boolean> {
    if (!this.session?.refresh_token || !this.apiKey) return false
    if (this.refreshInFlight) return this.refreshInFlight

    const run = (async () => {
      try {
        const pair = await this.http.request<TokenPair>({
          method: 'POST',
          path: '/v1/auth/refresh',
          auth: 'apiKey',
          body: {
            refresh_token: this.session!.refresh_token,
            ...(device ?? {}),
          },
        })
        this.persist(pair, 'TOKEN_REFRESHED')
        return true
      }
      catch {
        this.persist(null, 'SIGNED_OUT')
        return false
      }
      finally {
        this.refreshInFlight = null
      }
    })()

    this.refreshInFlight = run
    return run
  }

  // --- API publique ---

  getSession(): TokenPair | null {
    return this.session ? { ...this.session } : null
  }

  setSession(tokens: TokenPair | null): void {
    this.persist(tokens, tokens ? 'SIGNED_IN' : 'SIGNED_OUT')
  }

  onAuthStateChange(listener: AuthStateListener): Unsubscribe {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  async signup(email: string, password: string): Promise<TokenPair> {
    const pair = await this.http.request<TokenPair>({
      method: 'POST',
      path: '/v1/auth/signup',
      auth: 'apiKey',
      body: { email, password },
    })
    this.persist(pair, 'SIGNED_IN')
    return pair
  }

  async login(email: string, password: string, device?: DeviceMetadata): Promise<TokenPair> {
    const pair = await this.http.request<TokenPair>({
      method: 'POST',
      path: '/v1/auth/login',
      auth: 'apiKey',
      body: { email, password, ...(device ?? {}) },
    })
    this.persist(pair, 'SIGNED_IN')
    return pair
  }

  async refresh(device?: DeviceMetadata): Promise<TokenPair> {
    const current = this.session?.refresh_token
    if (!current) {
      throw new Error('No refresh token available')
    }
    const pair = await this.http.request<TokenPair>({
      method: 'POST',
      path: '/v1/auth/refresh',
      auth: 'apiKey',
      body: { refresh_token: current, ...(device ?? {}) },
    })
    this.persist(pair, 'TOKEN_REFRESHED')
    return pair
  }

  async logout(): Promise<void> {
    const refreshToken = this.session?.refresh_token
    this.persist(null, 'SIGNED_OUT')
    if (refreshToken) {
      await this.http.request<void>({
        method: 'POST',
        path: '/v1/auth/logout',
        auth: 'none',
        body: { refresh_token: refreshToken },
      })
    }
  }

  async logoutAll(): Promise<void> {
    await this.http.request<void>({
      method: 'POST',
      path: '/v1/auth/logout-all',
      auth: 'user',
    })
    this.persist(null, 'SIGNED_OUT')
  }

  async sessions(): Promise<SessionDto[]> {
    return this.http.request<SessionDto[]>({
      method: 'GET',
      path: '/v1/auth/sessions',
      auth: 'user',
    })
  }

  async revokeSession(sessionId: string): Promise<void> {
    await this.http.request<void>({
      method: 'DELETE',
      path: `/v1/auth/sessions/${encodeURIComponent(sessionId)}`,
      auth: 'user',
    })
  }

  async changePassword(currentPassword: string, newPassword: string): Promise<void> {
    await this.http.request<void>({
      method: 'POST',
      path: '/v1/auth/password',
      auth: 'user',
      body: {
        current_password: currentPassword,
        new_password: newPassword,
      },
    })
    // Le serveur révoque toutes les sessions dans la même transaction.
    this.persist(null, 'SIGNED_OUT')
  }

  async forgotPassword(email: string): Promise<void> {
    await this.http.request<void>({
      method: 'POST',
      path: '/v1/auth/forgot',
      auth: 'apiKey',
      body: { email },
    })
  }

  async resetPassword(token: string, newPassword: string): Promise<void> {
    await this.http.request<void>({
      method: 'POST',
      path: '/v1/auth/reset',
      auth: 'none',
      body: { token, new_password: newPassword },
    })
  }

  async loginWithGoogle(idToken: string, device?: DeviceMetadata): Promise<TokenPair> {
    const pair = await this.http.request<TokenPair>({
      method: 'POST',
      path: '/v1/auth/oauth/google',
      auth: 'apiKey',
      body: { id_token: idToken, ...(device ?? {}) },
    })
    this.persist(pair, 'SIGNED_IN')
    return pair
  }

  async loginWithApple(idToken: string, device?: DeviceMetadata): Promise<TokenPair> {
    const pair = await this.http.request<TokenPair>({
      method: 'POST',
      path: '/v1/auth/oauth/apple',
      auth: 'apiKey',
      body: { id_token: idToken, ...(device ?? {}) },
    })
    this.persist(pair, 'SIGNED_IN')
    return pair
  }

  async loginWithGitHub(code: string, device?: DeviceMetadata): Promise<TokenPair> {
    const pair = await this.http.request<TokenPair>({
      method: 'POST',
      path: '/v1/auth/oauth/github',
      auth: 'apiKey',
      body: { code, ...(device ?? {}) },
    })
    this.persist(pair, 'SIGNED_IN')
    return pair
  }
}
