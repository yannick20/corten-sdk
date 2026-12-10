import { CortenError } from './errors.js'
import type { HttpTransport } from './http.js'

/** Message in-app résolu pour l'utilisateur final (data-plane). */
export interface InAppMessage {
  id: string
  name: string
  /** Déclencheur : "on_login" | "on_event:<nom>" | "manual". */
  trigger: string
  /** Contenu JSONB libre : { title, body, cta_label?, cta_url?, layout? }. */
  content: Record<string, unknown>
}

/** Campagne in-app (renvoyée par les routes Console — snake_case API). */
export interface InAppCampaign {
  id: string
  name: string
  trigger: string
  /** Cible : "all" | segment/ filtro personnalisé. */
  audience: string
  /** Contenu JSONB libre : { title, body, cta_label?, cta_url?, layout? }. */
  content: Record<string, unknown>
  /** Nombre max d'impressions par utilisateur (null = illimité). */
  frequency_cap: number | null
  active: boolean
  created_at: string | null
  impressions: number | null
  clicks: number | null
}

export interface CreateInAppCampaignInput {
  name: string
  /** Déclencheur : "on_login" | "on_event:<nom>" | "manual". */
  trigger: string
  /** Cible : "all" ou segment personnalisé. */
  audience: string
  /** Contenu JSONB libre : { title, body, cta_label?, cta_url?, layout? }. */
  content: Record<string, unknown>
  /** Nombre max d'impressions par utilisateur (omis = illimité). */
  frequency_cap?: number
}

/**
 * Module IN-APP — messages contextuels affichés dans votre application.
 *
 * Deux plans :
 * - Console (JWT développeur via `setConsoleToken`) : gestion des campagnes.
 * - Data-plane (JWT utilisateur final via `auth.login()`) : `messages()` et
 *   `track()` — appelés depuis le SDK côté client.
 */
export class InAppModule {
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

  /** GET /console/inapp?project={id} — liste des campagnes du projet. */
  async list(projectId: string): Promise<InAppCampaign[]> {
    return this.http.request<InAppCampaign[]>({
      method: 'GET',
      path: `/console/inapp?project=${encodeURIComponent(projectId)}`,
      auth: 'none',
      headers: this.consoleHeaders(),
    })
  }

  /** POST /console/inapp?project={id} — crée une campagne (inactive par défaut). */
  async create(projectId: string, input: CreateInAppCampaignInput): Promise<InAppCampaign> {
    return this.http.request<InAppCampaign>({
      method: 'POST',
      path: `/console/inapp?project=${encodeURIComponent(projectId)}`,
      auth: 'none',
      headers: this.consoleHeaders(),
      body: input,
    })
  }

  /** DELETE /console/inapp/{id}?project={id} — supprime une campagne. */
  async delete(projectId: string, campaignId: string): Promise<void> {
    await this.http.request<void>({
      method: 'DELETE',
      path: `/console/inapp/${campaignId}?project=${encodeURIComponent(projectId)}`,
      auth: 'none',
      headers: this.consoleHeaders(),
    })
  }

  /** POST /console/inapp/{id}/toggle — active/désactive une campagne. */
  async toggle(projectId: string, campaignId: string, active: boolean): Promise<void> {
    await this.http.request<void>({
      method: 'POST',
      path: `/console/inapp/${campaignId}/toggle?project=${encodeURIComponent(projectId)}`,
      auth: 'none',
      headers: this.consoleHeaders(),
      body: { active },
    })
  }

  /**
   * GET /v1/inapp — messages in-app destinés à l'utilisateur final connecté
   * (data-plane : JWT utilisateur via `auth.login()`).
   */
  async messages(): Promise<InAppMessage[]> {
    return this.http.request<InAppMessage[]>({
      method: 'GET',
      path: '/v1/inapp',
    })
  }

  /**
   * POST /v1/inapp/track — enregistre une impression/clic sur une campagne
   * (data-plane : JWT utilisateur via `auth.login()`).
   */
  async track(campaignId: string): Promise<void> {
    await this.http.request<void>({
      method: 'POST',
      path: '/v1/inapp/track',
      body: { campaign_id: campaignId },
    })
  }
}
