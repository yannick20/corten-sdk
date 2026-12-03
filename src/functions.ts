import { CortenError } from './errors.js'
import type { HttpTransport } from './http.js'

export interface EdgeFunction {
  id: string
  name: string
  version: number
  verify_jwt: boolean
  timeout_ms: number
  /** Clés des secrets (valeurs scellées AES-256-GCM, jamais relues). */
  secret_keys: string[]
  enabled: boolean
  created_at: string
  updated_at: string
}

export interface InvokeFunctionResult {
  status: number
  body: unknown
  duration_ms: number
  /** Sortie de `console.log` / `console.warn` / `console.error` dans la sandbox. */
  logs: string[]
}

export interface DeployFunctionInput {
  /** Code JS exposant `function handler(req, ctx) { ... }`. */
  code: string
  verify_jwt?: boolean
  timeout_ms?: number
  enabled?: boolean
}

/**
 * Module EDGE FUNCTIONS (Cloud / Enterprise uniquement — routes absentes
 * du binaire Community, 404 en self-hosted).
 *
 * Le code JavaScript s'exécute dans une sandbox Boa embarquée dans
 * corten-server : isolation par invocation, timeout strict, secrets
 * chiffrés par projet exposés via `ctx.env`.
 */
export class FunctionsModule {
  constructor(
    private readonly http: HttpTransport,
    private readonly consoleToken: () => string | null,
  ) {}

  /**
   * En-têtes d'authentification Console (JWT développeur — niveau 1,
   * distinct du JWT utilisateur final). À définir via
   * `corten.setConsoleToken('...')` après `/console/auth/login`.
   */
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

  /** GET /console/functions?project={id} — liste des Edge Functions du projet. */
  async list(projectId: string): Promise<EdgeFunction[]> {
    return this.http.request<EdgeFunction[]>({
      method: 'GET',
      path: `/console/functions?project=${encodeURIComponent(projectId)}`,
      auth: 'none',
      headers: this.consoleHeaders(),
    })
  }

  /** PUT /console/functions/{name}?project={id} — déploie (crée ou met à jour). */
  async deploy(projectId: string, name: string, input: DeployFunctionInput): Promise<EdgeFunction> {
    return this.http.request<EdgeFunction>({
      method: 'PUT',
      path: `/console/functions/${encodeURIComponent(name)}?project=${encodeURIComponent(projectId)}`,
      auth: 'none',
      headers: this.consoleHeaders(),
      body: input,
    })
  }

  /** DELETE /console/functions/{name}?project={id} — supprime une fonction. */
  async delete(projectId: string, name: string): Promise<void> {
    await this.http.request<void>({
      method: 'DELETE',
      path: `/console/functions/${encodeURIComponent(name)}?project=${encodeURIComponent(projectId)}`,
      auth: 'none',
      headers: this.consoleHeaders(),
    })
  }

  /** PUT /console/functions/{name}/secrets?project={id} — scelle les secrets du projet. */
  async setSecrets(
    projectId: string,
    name: string,
    secrets: Record<string, string>,
  ): Promise<void> {
    await this.http.request<void>({
      method: 'PUT',
      path: `/console/functions/${encodeURIComponent(name)}/secrets?project=${encodeURIComponent(projectId)}`,
      auth: 'none',
      headers: this.consoleHeaders(),
      body: { secrets },
    })
  }

  /** GET /console/functions/{name}/logs?project={id} — historique d'invocation. */
  async logs(projectId: string, name: string, limit = 50): Promise<InvokeFunctionResult[]> {
    return this.http.request<InvokeFunctionResult[]>({
      method: 'GET',
      path: `/console/functions/${encodeURIComponent(name)}/logs?project=${encodeURIComponent(projectId)}&limit=${limit}`,
      auth: 'none',
      headers: this.consoleHeaders(),
    })
  }

  /**
   * POST /v1/functions/{name} — invoque la fonction du projet.
   * `verify_jwt: true` (défaut) exige une session utilisateur (`auth.login`).
   */
  async invoke(
    name: string,
    body?: unknown,
    options?: { query?: Record<string, string> },
  ): Promise<InvokeFunctionResult> {
    const qs = options?.query
      ? `?${new URLSearchParams(options.query).toString()}`
      : ''
    return this.http.request<InvokeFunctionResult>({
      method: 'POST',
      path: `/v1/functions/${encodeURIComponent(name)}${qs}`,
      auth: 'auto',
      body: body ?? {},
    })
  }
}
