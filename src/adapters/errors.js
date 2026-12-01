/** Errors shared by storage adapters. */

export class ConflictError extends Error {
  constructor(message = 'The record was changed by someone else') {
    super(message);
    this.name = 'ConflictError';
    this.code = 'CONFLICT';
  }
}

/** A bulk write that finished with per-entry failures. */
export class BatchWriteError extends Error {
  constructor(message, { saved = [], failures = [] } = {}) {
    super(message);
    this.name = 'BatchWriteError';
    this.code = 'BATCH_FAILED';
    this.saved = saved;
    this.failures = failures;
  }
}
