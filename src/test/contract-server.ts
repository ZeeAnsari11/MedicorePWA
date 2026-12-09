type Reply = { status?: number; body?: unknown; headers?: Record<string, string> }
type Req = { body: unknown; headers: Headers; query?: URLSearchParams }
type Stored = { hash: string; reply: Reply }

export type ServerCustomer = {
  id: string
  tenantId: string
  branchId?: string
  name: string
  phone?: string
  address: string
  code?: string
  territory: string
  city: string
  isDealer?: boolean
  deletedAt: string | null
  createdAt: string
  updatedAt: string
}

const REJECT = (status: number, code: string, message: string, extra: object = {}): Reply => ({
  status,
  body: { status: 'rejected', code, message, ...extra },
})

/**
 * In-repo reference implementation of docs/sync-push-contract.md for tests. It is the executable form of the
 * contract: the PWA is tested against it, and the real backend must pass the same suite when it is built.
 */
export function createContractServer(
  opts: { tenantId?: string; permissions?: string[]; readPermissions?: string[]; now?: () => number; settleLagMs?: number } = {},
) {
  const tenantId = opts.tenantId ?? 't1'
  const permissions = new Set(opts.permissions ?? ['customers:read', 'customers:create', 'customers:update', 'customers:delete'])
  const readPermissions = new Set(opts.readPermissions ?? ['customers:read'])
  const settleLagMs = opts.settleLagMs ?? 2000
  const idempotency = new Map<string, Stored>()
  const customers = new Map<string, ServerCustomer>()
  let tick = 0
  const stamp = () => new Date(Date.UTC(2026, 0, 1, 0, 0, ++tick)).toISOString()

  const server = {
    customers,
    /** Distinct ops applied (not duplicates), in order. */
    applied: [] as string[],
    /** Every request received, including replays. */
    requests: [] as Req[],
    permissions,
    /** One-shot faults, consumed in order. `afterApply` simulates a response lost after the write committed. */
    faults: [] as Array<{ reply: Reply; afterApply?: boolean }>,
    /** Ledger balances by customer id (served by the derived `customer_balances` feed). */
    balances: new Map<string, number>(),
    /** Clock used for the settle lag. Default is far in the future so everything is settled. */
    now: opts.now ?? (() => Date.UTC(2027, 0, 1)),
    /** Tombstones older than this are gone: a delta cursor before it gets 410. */
    tombstoneHorizon: '',
    pulls: [] as Array<{ collection: string; cursor: string | null; branch: string | null; scopeHeader: string | null }>,
    pullFaults: [] as Reply[],
    /** Another device edited a customer. */
    touch(id: string, patch: Partial<ServerCustomer>) {
      const c = customers.get(id)!
      Object.assign(c, patch, { updatedAt: stamp() })
      return c
    },
    /** Another device soft-deleted a customer. */
    remove(id: string) {
      const c = customers.get(id)!
      c.deletedAt = stamp()
      c.updatedAt = c.deletedAt
    },
    /** Gone without a tombstone (purged or never visible to this scope). */
    purge(id: string) {
      customers.delete(id)
    },
    /** Route table for mockApi(). */
    routes: () => ({
      'POST /sync/ops': (r: Req) => server.handle(r),
      'GET /sync/pull/customers': (r: Req) => server.handlePull('customers', r),
      'GET /sync/pull/customer_balances': (r: Req) => server.handlePull('customer_balances', r),
    }),
    handlePull(collection: string, req: Req): Reply {
      const q = req.query ?? new URLSearchParams()
      const raw = q.get('cursor')
      server.pulls.push({ collection, cursor: raw, branch: req.headers.get('X-Branch-Id'), scopeHeader: req.headers.get('X-Branch-Id') })
      if (req.headers.get('X-Sync-Contract') !== '1') return REJECT(400, 'unsupported_schema_version', 'Unknown contract version')
      const fault = server.pullFaults.shift()
      if (fault) return fault
      if (![...readPermissions].some((k) => permissions.has(k))) return REJECT(403, 'forbidden', 'Missing permission customers:read')

      const branch = req.headers.get('X-Branch-Id')
      const visible = [...customers.values()].filter((c) => !branch || branch === 'all' || c.branchId === branch)
      const settledThrough = new Date(server.now() - settleLagMs).toISOString()
      if (collection === 'customer_balances') {
        const items = visible
          .filter((c) => !c.deletedAt && server.balances.has(c.id))
          .map((c) => ({ id: c.id, updatedAt: settledThrough, deleted: false, data: { outstandingBalance: server.balances.get(c.id)! } }))
        return { status: 200, body: { status: 'ok', collection, mode: 'snapshot', items, cursor: '', hasMore: false, snapshotComplete: true, settledThrough, serverTime: settledThrough } }
      }

      let cur = { t: '', id: '', m: 's' as 's' | 'd' }
      if (raw) {
        try {
          cur = JSON.parse(atob(raw))
          if (typeof cur.t !== 'string' || typeof cur.id !== 'string' || (cur.m !== 's' && cur.m !== 'd')) throw new Error('shape')
        } catch {
          return REJECT(400, 'bad_cursor', 'Cursor not understood')
        }
        if (cur.m === 'd' && cur.t && cur.t < server.tombstoneHorizon) return REJECT(410, 'cursor_expired', 'Cursor is older than the retained history')
      }
      const snapshot = cur.m === 's'
      const limit = Math.min(500, Math.max(1, Number(q.get('limit') ?? 200)))
      const after = visible
        .filter((c) => c.updatedAt <= settledThrough && (c.updatedAt > cur.t || (c.updatedAt === cur.t && c.id > cur.id)))
        .filter((c) => !snapshot || !c.deletedAt) // snapshots list live rows only; deltas carry tombstones
        .sort((a, b) => (a.updatedAt === b.updatedAt ? (a.id < b.id ? -1 : 1) : a.updatedAt < b.updatedAt ? -1 : 1))
      const page = after.slice(0, limit)
      const hasMore = after.length > page.length
      const last = page.at(-1)
      const next = last
        ? { t: last.updatedAt, id: last.id, m: snapshot && hasMore ? 's' : 'd' }
        : snapshot
          ? { t: settledThrough, id: '', m: 'd' }
          : cur
      const items = page.map((c) => ({ id: c.id, updatedAt: c.updatedAt, deleted: !!c.deletedAt, ...(c.deletedAt ? {} : { data: { ...c } }) }))
      return {
        status: 200,
        body: {
          status: 'ok', collection, mode: snapshot ? 'snapshot' : 'delta', items, cursor: btoa(JSON.stringify(next)), hasMore,
          snapshotComplete: snapshot && !hasMore, settledThrough, serverTime: settledThrough,
        },
      }
    },
    handle(req: Req): Reply {
      server.requests.push(req)
      const b = req.body as Record<string, unknown> | undefined
      const key = req.headers.get('Idempotency-Key')
      if (req.headers.get('X-Sync-Contract') !== '1') return REJECT(400, 'unsupported_schema_version', 'Unknown contract version')
      if (!b || typeof b.opId !== 'string' || key !== b.opId) return REJECT(400, 'validation_failed', 'Idempotency-Key must equal opId')
      if ((b.opSchemaVersion as number) !== 1) return REJECT(422, 'unsupported_schema_version', 'Unsupported op schema')
      if (JSON.stringify(b).length > 256 * 1024) return REJECT(413, 'payload_too_large', 'Too large')

      const hash = JSON.stringify(b)
      const prior = idempotency.get(`${tenantId}|${b.opId}`)
      if (prior) {
        if (prior.hash !== hash) return REJECT(422, 'opid_reuse', 'This opId was already used with different content')
        const body = prior.reply.body as { status: string }
        return body.status === 'applied' ? { ...prior.reply, body: { ...body, status: 'duplicate' } } : prior.reply
      }

      const fault = server.faults[0]
      if (fault && !fault.afterApply) {
        server.faults.shift()
        return fault.reply
      }
      const reply = server.apply(b)
      idempotency.set(`${tenantId}|${b.opId}`, { hash, reply }) // same step as the write: never one without the other
      if (fault?.afterApply) {
        server.faults.shift()
        return fault.reply
      }
      return reply
    },
    apply(b: Record<string, unknown>): Reply {
      const type = String(b.type)
      const p = (b.payload ?? {}) as Record<string, unknown>
      const id = String(b.clientId)
      const need = (k: string) => permissions.has(k) || REJECT(403, 'forbidden', `Missing permission ${k}`)
      const ok = (c: ServerCustomer): Reply => ({
        status: 200,
        body: { status: 'applied', opId: b.opId, result: c, serverUpdatedAt: c.updatedAt, serverTime: stamp() },
      })

      if (type === 'customer.create') {
        const perm = need('customers:create')
        if (perm !== true) return perm
        const fields: Record<string, string> = {}
        if (typeof p.name !== 'string' || p.name.trim().length < 2) fields.name = 'Name must be at least 2 characters'
        for (const f of ['address', 'territory', 'city']) if (typeof p[f] !== 'string' || !(p[f] as string).trim()) fields[f] = `${f} is required`
        if (Object.keys(fields).length) return REJECT(422, 'validation_failed', Object.values(fields)[0], { fields })
        if (customers.has(id)) return REJECT(409, 'conflict', 'A customer with this id already exists')
        if (p.code && [...customers.values()].some((c) => c.code === p.code)) return REJECT(409, 'conflict', `Code ${String(p.code)} is already used`)
        const now = stamp()
        const c: ServerCustomer = {
          id, tenantId, branchId: b.branchId as string | undefined, name: String(p.name).trim(), phone: p.phone as string | undefined, address: String(p.address).trim(),
          code: p.code as string | undefined, territory: String(p.territory).trim(), city: String(p.city).trim(),
          isDealer: p.isDealer as boolean | undefined, deletedAt: null, createdAt: now, updatedAt: now,
        }
        customers.set(id, c)
        server.applied.push(String(b.opId))
        return ok(c)
      }

      if (type === 'customer.update' || type === 'customer.delete') {
        const perm = need(type === 'customer.update' ? 'customers:update' : 'customers:delete')
        if (perm !== true) return perm
        const cur = customers.get(id)
        if (!cur) return REJECT(404, 'entity_not_found', 'Customer not found')
        const expect = (b.expect as { updatedAt?: string } | undefined)?.updatedAt
        if (expect && expect !== cur.updatedAt) return REJECT(409, 'conflict', 'Changed on the server since you last saw it', { result: cur })
        if (type === 'customer.update') {
          if (typeof p.name === 'string' && p.name.trim().length < 2) return REJECT(422, 'validation_failed', 'Name must be at least 2 characters')
          Object.assign(cur, p, { updatedAt: stamp() })
        } else {
          cur.deletedAt = cur.deletedAt ?? stamp()
          cur.updatedAt = stamp()
        }
        server.applied.push(String(b.opId))
        return ok(cur)
      }
      return REJECT(422, 'unknown_op_type', `Unknown op type ${type}`)
    },
  }
  return server
}

export type ContractServer = ReturnType<typeof createContractServer>
