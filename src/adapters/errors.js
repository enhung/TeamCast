/** Errors shared by storage adapters. */

export class ConflictError extends Error {
  constructor(message = 'The record was changed by someone else') {
    super(message);
    this.name = 'ConflictError';
    this.code = 'CONFLICT';
  }
}
