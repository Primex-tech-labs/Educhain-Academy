/** Base class for every error raised by this SDK. */
export class SdkError extends Error {
  constructor(message: string) {
    super(message);
    this.name = new.target.name;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

/** Raised before any RPC call when caller-supplied inputs are invalid. */
export class ValidationError extends SdkError {
  constructor(detail: string) {
    super(`Invalid SDK input: ${detail}`);
  }
}

/** The RPC endpoint could not be reached or returned a transport failure. */
export class NetworkError extends SdkError {
  readonly cause: unknown;

  constructor(cause: unknown) {
    super(
      `Network request failed: ${
        cause instanceof Error ? cause.message : String(cause)
      }`,
    );
    this.cause = cause;
  }
}

/** The contract call was simulated and rejected. */
export class SimulationError extends SdkError {
  constructor(detail: string) {
    super(`Simulation failed: ${detail}`);
  }
}

/** The contract reported that the requested on-chain entry does not exist. */
export class EntryNotFoundError extends SimulationError {
  constructor(detail: string) {
    super(`on-chain entry not found: ${detail}`);
  }
}

/** Thrown when get_score is called for an address that has no computed score yet. */
export class ScoreNotComputedError extends SimulationError {
  constructor(address: string) {
    super(`score not computed for address: ${address}`);
  }
}

/** Thrown when a contract rejects an unauthorized caller or unregistered issuer. */
export class ContractAuthError extends SimulationError {
  constructor(detail: string) {
    super(`authorization rejected: ${detail}`);
  }
}

/** Thrown when a signed Soroban transaction submission is rejected by RPC. */
export class SubmissionError extends SdkError {
  readonly status: string;
  readonly errorResult: unknown;

  constructor(status: string, errorResult: unknown) {
    super(`Transaction submission failed (${status}): ${String(errorResult)}`);
    this.status = status;
    this.errorResult = errorResult;
  }
}

/** The RPC response did not match the shape the SDK expects. */
export class MalformedResponseError extends SdkError {
  constructor(detail: string) {
    super(`Malformed RPC response: ${detail}`);
  }
}
