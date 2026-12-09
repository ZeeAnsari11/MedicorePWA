export class OpInFlightError extends Error {
  constructor() {
    super('This change is being sent right now. Try again in a moment.')
    this.name = 'OpInFlightError'
  }
}
export class OpNotEditableError extends Error {
  constructor(status: string) {
    super(`A ${status} change cannot be edited.`)
    this.name = 'OpNotEditableError'
  }
}
export class ConflictResolutionError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ConflictResolutionError'
  }
}
