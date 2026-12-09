import Dexie from 'dexie'
import { v7 as uuidv7 } from 'uuid'
import { Protector, type CryptoConfig } from '@/security/crypto'
import { CursorRepo, EntityRepo, IdMapRepo, MetaRepo, OutboxRepo, SyncLogRepo } from './repos'
import { accountDbName } from './names'
import { createDexie, MIGRATIONS, type Migration } from './schema'
import type { CursorRow, EntityRow, IdMapRow, MetaRow, OutboxOp, SyncLogRow } from './types'

/** The stored database is newer than this build (e.g. after a rollback). Data is left untouched. */
export class DbTooNewError extends Error {
  constructor() {
    super('This device holds data from a newer version of the app. Update the app to continue.')
    this.name = 'DbTooNewError'
  }
}
export class StorageUnavailableError extends Error {
  constructor() {
    super('This browser cannot store data offline (private mode or storage blocked).')
    this.name = 'StorageUnavailableError'
  }
}

export type UnconfirmedCounts = { pending: number; needsAttention: number }

type OpenOpts = {
  migrations?: Migration[]
  /** Test hook: cheaper key derivation. */
  kdfIterations?: number
  onOutboxChange?: (c: UnconfirmedCounts) => void
}

export class UserDb {
  readonly meta: MetaRepo
  readonly outbox: OutboxRepo
  readonly entities: EntityRepo
  readonly idmap: IdMapRepo
  readonly syncLog: SyncLogRepo
  readonly cursors: CursorRepo

  private constructor(
    readonly name: string,
    readonly dexie: Dexie,
    readonly protector: Protector,
    private notify: (c: UnconfirmedCounts) => void,
  ) {
    const t = <R, K>(n: string) => dexie.table<R, K>(n)
    this.meta = new MetaRepo(t<MetaRow, string>('meta'))
    this.outbox = new OutboxRepo(dexie, t<OutboxOp, string>('outbox'), protector, () => void this.emitCounts())
    this.entities = new EntityRepo(dexie, t<EntityRow, [string, string]>('entities'), protector)
    this.idmap = new IdMapRepo(t<IdMapRow, string>('idmap'))
    this.syncLog = new SyncLogRepo(t<SyncLogRow, number>('syncLog'))
    this.cursors = new CursorRepo(t<CursorRow, string>('cursors'))
  }

  static async open(tenantId: string, userId: string, opts: OpenOpts = {}): Promise<UserDb> {
    return UserDb.openNamed(await accountDbName(tenantId, userId), opts)
  }

  static async openNamed(name: string, opts: OpenOpts = {}): Promise<UserDb> {
    const dexie = createDexie(name, opts.migrations ?? MIGRATIONS)
    try {
      await dexie.open()
    } catch (e) {
      const n = (e as { name?: string } | null)?.name
      if (n === 'VersionError') throw new DbTooNewError()
      if (n === 'SecurityError' || n === 'InvalidStateError' || n === 'MissingAPIError' || n === 'OpenFailedError') {
        throw new StorageUnavailableError()
      }
      throw e
    }
    // Dexie 4 happily opens a database whose stored version is NEWER than this build declares (e.g. after an
    // app rollback). Writing to it with older code could corrupt invariants, so refuse and leave it untouched.
    const declared = Math.max(...(opts.migrations ?? MIGRATIONS).map((m) => m.version))
    const installed = Math.round(dexie.backendDB().version / 10) // Dexie stores version × 10
    if (installed > declared) {
      dexie.close()
      throw new DbTooNewError()
    }

    const metaRow = await dexie.table<MetaRow, string>('meta').get('crypto')
    const cfg = (metaRow?.value as CryptoConfig | undefined) ?? { level: 'L1' }
    const db = new UserDb(name, dexie, new Protector(cfg, { iterations: opts.kdfIterations }), opts.onOutboxChange ?? (() => {}))
    return db
  }

  /** Stable per-device id (used to tag outbox ops). */
  async deviceId(): Promise<string> {
    let id = await this.meta.get<string>('deviceId')
    if (!id) {
      id = uuidv7()
      await this.meta.set('deviceId', id)
    }
    return id
  }

  async emitCounts(): Promise<UnconfirmedCounts> {
    const c = await this.outbox.counts()
    // Records in conflict also need the user's decision, so they count as "needs attention".
    const conflicts = (await this.entities.conflictKeys()).size
    const out = { pending: c.pending + c.inflight + c.blocked + c.failed_retryable, needsAttention: c.rejected + conflicts }
    this.notify(out)
    return out
  }

  // ---- protection level ---------------------------------------------------------------------

  /** Switch this database to L2. Existing sensitive rows are re-sealed. Needs the current secret (PIN/passphrase). */
  async enableProtection(secret: string): Promise<void> {
    if (this.protector.level === 'L2') return
    const outbox = await this.outbox.list()
    const entities = await this.allEntities()
    const cfg = await this.protector.enable(secret)
    await this.meta.set('crypto', cfg)
    for (const op of outbox) await this.outbox.update(op.opId, {})
    for (const row of entities) await this.entities.put(row)
  }

  async changeSecret(oldSecret: string, newSecret: string): Promise<void> {
    const cfg = await this.protector.rewrap(oldSecret, newSecret)
    await this.meta.set('crypto', cfg)
  }

  private async allEntities(): Promise<EntityRow[]> {
    const collections = await this.dexie.table<EntityRow>('entities').orderBy('collection').uniqueKeys()
    const rows: EntityRow[] = []
    for (const c of collections) rows.push(...(await this.entities.list(String(c))))
    return rows
  }

  close(): void {
    this.protector.lock()
    this.dexie.close()
  }

  async destroy(): Promise<void> {
    this.protector.lock()
    await this.dexie.delete()
  }
}

export async function deleteAllMedicoreDatabases(): Promise<void> {
  const names = (await Dexie.getDatabaseNames()).filter((n) => n.startsWith('medicore-'))
  await Promise.all(names.map((n) => Dexie.delete(n)))
}
