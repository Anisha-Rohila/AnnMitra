import mongoose from 'mongoose';

/**
 * Append-only audit trail (PHASE-1 §6). Entries can be inserted and read, never changed.
 *
 * SECURITY CONTRACT for writers (decision D-f):
 * `before` and `after` are free-form (Mixed) and this model does NOT inspect them. The
 * milestone 1.4 audit service is the only code allowed to write entries. It MUST sanitise
 * `before` and `after`, and MUST reject an entry that would contain a password, a password
 * hash, or any token or token hash (refresh, access, verification, reset), at any depth.
 * Nothing else may call `AuditLog.create` or `AuditLog.insertMany` directly.
 *
 * Append-only guard (decision D-c): every Mongoose update, replace and delete path throws
 * `AuditLogImmutableError`. Residual risks, accepted: code can bypass Mongoose middleware
 * through the raw driver (`AuditLog.collection`) or the per-call `{ middleware: false }`
 * option. Neither is used for AuditLog, and code review must keep it that way.
 */
export class AuditLogImmutableError extends Error {
  /** @param {string} operation the refused operation */
  constructor(operation) {
    super(`AuditLog is append-only: ${operation} is not allowed`);
    this.name = 'AuditLogImmutableError';
    this.operation = operation;
  }
}

const auditLogSchema = new mongoose.Schema(
  {
    // Absent for system or anonymous actions (e.g. a login failure for an unknown email).
    actor: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    action: { type: String, required: true },
    entity: { type: String, required: true },
    entityId: { type: String, required: true },
    before: { type: mongoose.Schema.Types.Mixed },
    after: { type: mongoose.Schema.Types.Mixed },
    ip: { type: String, required: true },
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
    toJSON: {
      transform(doc, ret) {
        const { _id, __v: _version, ...rest } = ret;
        return { id: String(_id), ...rest };
      },
    },
  },
);

const QUERY_WRITE_OPERATIONS = Object.freeze([
  'updateOne',
  'updateMany',
  'findOneAndUpdate',
  'replaceOne',
  'findOneAndReplace',
  'deleteOne',
  'deleteMany',
  'findOneAndDelete',
]);

for (const operation of QUERY_WRITE_OPERATIONS) {
  auditLogSchema.pre(operation, { query: true, document: false }, function refuseQueryWrite() {
    throw new AuditLogImmutableError(operation);
  });
}

// Document methods: `doc.updateOne()` and `doc.deleteOne()`.
for (const operation of ['updateOne', 'deleteOne']) {
  auditLogSchema.pre(operation, { query: false, document: true }, function refuseDocWrite() {
    throw new AuditLogImmutableError(`document.${operation}`);
  });
}

// `save()` may insert a new entry but never re-save an existing one.
auditLogSchema.pre('save', function refuseResave() {
  if (!this.isNew) throw new AuditLogImmutableError('save of an existing entry');
});

// `bulkWrite` may contain only inserts.
auditLogSchema.pre('bulkWrite', function refuseBulkChanges(ops) {
  const changes = (ops ?? []).filter((op) => Object.keys(op)[0] !== 'insertOne');
  if (changes.length > 0) throw new AuditLogImmutableError('bulkWrite with update or delete');
});

auditLogSchema.index({ entity: 1, entityId: 1 });
auditLogSchema.index({ actor: 1 });
auditLogSchema.index({ action: 1, createdAt: 1 });

/** @type {mongoose.Model} */
export const AuditLog = mongoose.models.AuditLog ?? mongoose.model('AuditLog', auditLogSchema);
