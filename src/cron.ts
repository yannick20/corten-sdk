import { CortenError } from './errors.js'
import type { HttpTransport } from './http.js'

/** Cible d'exécution d'un cron job : webhook HTTP ou Edge Function (Cloud). */
export type CronTargetType = 'http' | 'function'

export interface CronJob {
  id: string
  name: string
  /** Expression cron standard 5 champs (UTC), ex. "0 3 * * *" ou "15 * * * *". */
  schedule: string
  target_type: CronTargetType
  target_url: string | null
  target_function: string | null
  http_method: string
  has_headers: boolean
  payload: unknown
  timeout_ms: number
  max_retries: number
  enabled: boolean
  next_run_at: string
  last_run_at: string | null
  last_status: 'success' | 'failed' | null
  created_at: string
  updated_at: string
}

export interface CronRun {
  id: string
  job_id: string
  status: 'running' | 'success' | 'failed'
  attempt: number
  http_status: number | null
  duration_ms: number | null
  response_preview: string | null
  error_message: string | null
  started_at: string
  finished_at: string | null
}

export interface CreateCronJobInput {
  name: string
  schedule: string
  target_type?: CronTargetType
  target_url?: string
  target_function?: string
  http_method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  /** En-têtes scellés AES-256-GCM côté serveur, jamais relis en clair. */
  headers?: Record<string, string>
  payload?: unknown
  timeout_ms?: number
  max_retries?: number
  enabled?: boolean
}

export interface UpdateCronJobInput {
  schedule?: string
  target_type?: CronTargetType
  target_url?: string
  target_function?: string
  http_method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  headers?: Record<string, string>
  payload?: unknown
  timeout_ms?: number
  max_retries?: number
  enabled?: boolean
}

/**
 * Module CRON JOBS & SCHEDULED TASKS (Community + Cloud).
 *
 * Routes Console (JWT développeur + `?project=`) et data-plane
 * (`/v1/cron`, api_key serveur uniquement).
 */
export class CronModule {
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

  /** GET /console/cron?project={id} — liste des cron jobs du projet. */
  async list(projectId: string): Promise<CronJob[]> {
    return this.http.request<CronJob[]>({
      method: 'GET',
      path: `/console/cron?project=${encodeURIComponent(projectId)}`,
      auth: 'none',
      headers: this.consoleHeaders(),
    })
  }

  /** POST /console/cron?project={id} — crée un cron job. */
  async create(projectId: string, input: CreateCronJobInput): Promise<CronJob> {
    return this.http.request<CronJob>({
      method: 'POST',
      path: `/console/cron?project=${encodeURIComponent(projectId)}`,
      auth: 'none',
      headers: this.consoleHeaders(),
      body: input,
    })
  }

  /** PUT /console/cron/{id}?project={id} — met à jour un cron job. */
  async update(projectId: string, jobId: string, input: UpdateCronJobInput): Promise<CronJob> {
    return this.http.request<CronJob>({
      method: 'PUT',
      path: `/console/cron/${jobId}?project=${encodeURIComponent(projectId)}`,
      auth: 'none',
      headers: this.consoleHeaders(),
      body: input,
    })
  }

  /** DELETE /console/cron/{id}?project={id} — supprime un cron job. */
  async delete(projectId: string, jobId: string): Promise<void> {
    await this.http.request<void>({
      method: 'DELETE',
      path: `/console/cron/${jobId}?project=${encodeURIComponent(projectId)}`,
      auth: 'none',
      headers: this.consoleHeaders(),
    })
  }

  /** POST /console/cron/{id}/trigger?project={id} — exécution manuelle immédiate. */
  async trigger(projectId: string, jobId: string): Promise<CronRun> {
    return this.http.request<CronRun>({
      method: 'POST',
      path: `/console/cron/${jobId}/trigger?project=${encodeURIComponent(projectId)}`,
      auth: 'none',
      headers: this.consoleHeaders(),
    })
  }

  /** GET /console/cron/{id}/runs?project={id} — historique des exécutions. */
  async runs(projectId: string, jobId: string, limit = 20): Promise<CronRun[]> {
    return this.http.request<CronRun[]>({
      method: 'GET',
      path: `/console/cron/${jobId}/runs?project=${encodeURIComponent(projectId)}&limit=${limit}`,
      auth: 'none',
      headers: this.consoleHeaders(),
    })
  }

  // --- Data-plane (api_key serveur) -------------------------------------

  /** GET /v1/cron — liste les cron jobs (api_key serveur requise). */
  async listServer(): Promise<CronJob[]> {
    return this.http.request<CronJob[]>({
      method: 'GET',
      path: '/v1/cron',
      auth: 'apiKey',
    })
  }

  /** POST /v1/cron/{name}/trigger — déclenche un cron job par son nom (api_key serveur). */
  async triggerServer(name: string): Promise<CronRun> {
    return this.http.request<CronRun>({
      method: 'POST',
      path: `/v1/cron/${encodeURIComponent(name)}/trigger`,
      auth: 'apiKey',
    })
  }
}
