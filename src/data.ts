import type { HttpTransport } from './http.js'
import type { RealtimeModule } from './realtime.js'
import type {
  Document,
  JsonObject,
  QueryOptions,
  RealtimeEvent,
  SortDirection,
  Unsubscribe,
  WhereFilter,
  WhereOperator,
} from './types.js'

/** Convertit un `QueryOptions` en query string exacte attendue par `GET /v1/docs`. */
export function buildDocsQueryString(collection: string, opts?: QueryOptions): string {
  const parts: string[] = [`collection=${encodeURIComponent(collection)}`]

  if (opts?.filters) {
    for (const f of opts.filters) {
      const key = encodeFilterKey(f.field, f.op)
      const val = Array.isArray(f.value)
        ? f.value.map(v => encodeURIComponent(String(v))).join(',')
        : encodeURIComponent(String(f.value))
      parts.push(`${key}=${val}`)
    }
  }

  if (opts?.sort) {
    const dir = opts.sort.direction ?? 'asc'
    parts.push(`sort=${encodeURIComponent(opts.sort.field)}:${dir}`)
  }

  if (opts?.limit !== undefined) {
    parts.push(`limit=${opts.limit}`)
  }

  if (opts?.offset !== undefined) {
    parts.push(`offset=${opts.offset}`)
  }

  return parts.join('&')
}

function encodeFilterKey(field: string, op: WhereOperator): string {
  switch (op) {
    case '==': return `f.${field}`
    case 'in': return `f.${field}.in`
    case '<': return `f.${field}.lt`
    case '<=': return `f.${field}.lte`
    case '>': return `f.${field}.gt`
    case '>=': return `f.${field}.gte`
    case 'contains': return `f.${field}.contains`
  }
}

/** Query builder chaînable façon Firestore (`db.collection('todos').where(...).orderBy(...).get()`). */
export class CollectionQuery<T = JsonObject> {
  private readonly filters: WhereFilter[] = []
  private sortSpec?: { field: string; direction: SortDirection }
  private limitVal?: number
  private offsetVal?: number

  constructor(
    private readonly collectionName: string,
    private readonly http: HttpTransport,
    private readonly realtime: RealtimeModule,
  ) {}

  where(field: string, op: WhereOperator, value: WhereFilter['value']): this {
    this.filters.push({ field, op, value })
    return this
  }

  orderBy(field: string, direction: SortDirection = 'asc'): this {
    this.sortSpec = { field, direction }
    return this
  }

  limit(n: number): this {
    this.limitVal = n
    return this
  }

  offset(n: number): this {
    this.offsetVal = n
    return this
  }

  private toOptions(): QueryOptions {
    return {
      filters: this.filters.length ? [...this.filters] : undefined,
      sort: this.sortSpec,
      limit: this.limitVal,
      offset: this.offsetVal,
    }
  }

  async get(): Promise<Document<T>[]> {
    const qs = buildDocsQueryString(this.collectionName, this.toOptions())
    return this.http.request<Document<T>[]>({
      method: 'GET',
      path: `/v1/docs?${qs}`,
    })
  }

  /**
   * Charge le snapshot initial puis fusionne les événements WebSocket temps réel
   * (`created`, `updated`, `deleted`) sur la collection.
   */
  onSnapshot(
    onChange: (docs: Document<T>[]) => void,
    onError?: (err: unknown) => void,
  ): Unsubscribe {
    const map = new Map<string, Document<T>>()
    let active = true

    const emit = () => {
      if (!active) return
      onChange([...map.values()])
    }

    const unsubWs = this.realtime.subscribe<Document<T>>(this.collectionName, (ev) => {
      if (!active) return
      if (ev.op === 'created' || ev.op === 'updated') {
        map.set(ev.doc.id, ev.doc)
        emit()
      }
      else if (ev.op === 'deleted') {
        map.delete(ev.doc.id)
        emit()
      }
    })

    this.get()
      .then((initial) => {
        if (!active) return
        for (const doc of initial) {
          if (!map.has(doc.id)) {
            map.set(doc.id, doc)
          }
        }
        emit()
      })
      .catch((err) => {
        if (active && onError) onError(err)
      })

    return () => {
      active = false
      unsubWs()
    }
  }
}

export class CollectionRef<T = JsonObject> {
  constructor(
    readonly name: string,
    private readonly http: HttpTransport,
    private readonly realtime: RealtimeModule,
  ) {}

  async add(data: T): Promise<Document<T>> {
    return this.http.request<Document<T>>({
      method: 'POST',
      path: '/v1/docs',
      body: { collection: this.name, data },
    })
  }

  async get(id: string): Promise<Document<T>> {
    return this.http.request<Document<T>>({
      method: 'GET',
      path: `/v1/docs/${encodeURIComponent(id)}`,
    })
  }

  async list(options?: QueryOptions): Promise<Document<T>[]> {
    const qs = buildDocsQueryString(this.name, options)
    return this.http.request<Document<T>[]>({
      method: 'GET',
      path: `/v1/docs?${qs}`,
    })
  }

  async update(id: string, data: T): Promise<Document<T>> {
    return this.http.request<Document<T>>({
      method: 'PUT',
      path: `/v1/docs/${encodeURIComponent(id)}`,
      body: { data },
    })
  }

  async delete(id: string): Promise<void> {
    await this.http.request<void>({
      method: 'DELETE',
      path: `/v1/docs/${encodeURIComponent(id)}`,
    })
  }

  where(field: string, op: WhereOperator, value: WhereFilter['value']): CollectionQuery<T> {
    return new CollectionQuery<T>(this.name, this.http, this.realtime).where(field, op, value)
  }

  orderBy(field: string, direction: SortDirection = 'asc'): CollectionQuery<T> {
    return new CollectionQuery<T>(this.name, this.http, this.realtime).orderBy(field, direction)
  }

  limit(n: number): CollectionQuery<T> {
    return new CollectionQuery<T>(this.name, this.http, this.realtime).limit(n)
  }

  offset(n: number): CollectionQuery<T> {
    return new CollectionQuery<T>(this.name, this.http, this.realtime).offset(n)
  }

  onSnapshot(
    onChange: (docs: Document<T>[]) => void,
    onError?: (err: unknown) => void,
  ): Unsubscribe {
    return new CollectionQuery<T>(this.name, this.http, this.realtime).onSnapshot(onChange, onError)
  }

  onEvent(onEvent: (event: RealtimeEvent<Document<T>>) => void): Unsubscribe {
    return this.realtime.subscribe<Document<T>>(this.name, onEvent)
  }
}

export class DataModule {
  constructor(
    private readonly http: HttpTransport,
    private readonly realtime: RealtimeModule,
  ) {}

  collection<T = JsonObject>(name: string): CollectionRef<T> {
    return new CollectionRef<T>(name, this.http, this.realtime)
  }
}
