import { ObjectId } from 'bson'
import { v7 as uuidv7 } from 'uuid'
import { OP_SCHEMA_VERSION, type OutboxOp } from '@/db'

/** Time-ordered id for operations and for entities whose server id is a UUID. */
export { uuidv7 }

/** 24-hex Mongo-style id, for entities the server stores under an ObjectId. */
export const objectId = (): string => new ObjectId().toHexString()

export type NewOpInput = Pick<OutboxOp, 'type' | 'entity' | 'payload' | 'tenantId' | 'ownerUserId' | 'deviceId'> &
  Partial<Pick<OutboxOp, 'opId' | 'clientId' | 'branchId' | 'dependsOn' | 'expect' | 'preconditions' | 'createdAt'>>

/** Builds a pending op. The opId doubles as the server-side idempotency key, so it is generated once and never changes. */
export function newOp(input: NewOpInput): OutboxOp {
  return {
    ...input,
    opId: input.opId ?? uuidv7(),
    clientId: input.clientId ?? uuidv7(),
    dependsOn: input.dependsOn ?? [],
    opSchemaVersion: OP_SCHEMA_VERSION,
    createdAt: input.createdAt ?? Date.now(),
    status: 'pending',
    attempts: 0,
  }
}
