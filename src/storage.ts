import type { HttpTransport } from './http.js'
import type { UploadResult } from './types.js'

export class StorageModule {
  constructor(private readonly http: HttpTransport) {}

  /**
   * Upload un fichier chiffré (`POST /v1/storage/upload`).
   * Accepte `File`, `Blob`, ou `Uint8Array` (avec `filename` recommandé pour `Blob`/`Uint8Array`).
   */
  async upload(
    file: Blob | Uint8Array,
    filename?: string,
    mimeType = 'application/octet-stream',
  ): Promise<UploadResult> {
    const formData = new FormData()
    let blob: Blob
    let resolvedName = filename

    if (file instanceof Uint8Array) {
      const copy = new Uint8Array(file.byteLength)
      copy.set(file)
      blob = new Blob([copy.buffer], { type: mimeType })
      resolvedName ??= 'file.bin'
    }
    else {
      blob = file
      const maybeNamed = file as Blob & { name?: string }
      resolvedName ??= maybeNamed.name || 'file.bin'
    }

    formData.append('file', blob, resolvedName)

    return this.http.request<UploadResult>({
      method: 'POST',
      path: '/v1/storage/upload',
      formData,
    })
  }

  /**
   * Télécharge un fichier déchiffré (`GET /v1/storage/files/{id}`).
   * Si `token` (HMAC d'URL signée) est fourni, aucun en-tête Authorization n'est requis.
   */
  async download(fileId: string, token?: string): Promise<ArrayBuffer> {
    const qs = token ? `?token=${encodeURIComponent(token)}` : ''
    return this.http.request<ArrayBuffer>({
      method: 'GET',
      path: `/v1/storage/files/${encodeURIComponent(fileId)}${qs}`,
      auth: token ? 'none' : 'auto',
      rawResponse: true,
    })
  }

  /** Construit l'URL absolue à partir d'une `signed_url` relative retournée par `upload()`. */
  resolveSignedUrl(signedUrl: string): string {
    if (/^https?:\/\//.test(signedUrl)) return signedUrl
    const path = signedUrl.startsWith('/') ? signedUrl : `/${signedUrl}`
    return `${this.http.baseUrl}${path}`
  }

  /** Supprime un fichier (S3 + métadonnées base — `DELETE /v1/storage/files/{id}`). */
  async delete(fileId: string): Promise<void> {
    await this.http.request<void>({
      method: 'DELETE',
      path: `/v1/storage/files/${encodeURIComponent(fileId)}`,
    })
  }
}
