import {
  Contract,
  TransactionBuilder,
  BASE_FEE,
  Account,
  scValToNative,
  nativeToScVal,
  Address,
  xdr,
} from "@stellar/stellar-sdk";
import * as StellarSdkNamespace from "@stellar/stellar-sdk";

/**
 * Resolve the Soroban RPC namespace across stellar-sdk majors. Older releases
 * export `SorobanRpc`; v13+ renamed it (to `rpc` / `Soroban`). Resolving at
 * runtime keeps this SDK compatible across the supported version range.
 */
function sorobanRpc(): any {
  const sdk: any = StellarSdkNamespace;
  return sdk.rpc ?? sdk.Soroban ?? sdk.SorobanRpc;
}

function assembleSorobanTx(tx: any, sim: any): any {
  const rpcMod = sorobanRpc();
  const assemble = rpcMod?.assembleTransaction ?? rpcMod?.Api?.assembleTransaction;
  if (typeof assemble !== "function") {
    throw new SdkError("Soroban RPC assembleTransaction helper is unavailable");
  }
  return assemble(tx, sim);
}

export const MIN_SCORE = 300;
export const MAX_SCORE = 850;

export interface ScoreRecord {
  score: number;
  lastUpdated: number;
  vcCount: number;
  repaymentRate: number;
  txVolume30d: bigint;
}

export interface ProtocolConfig {
  identityOracleId: string;
  creditOracleId: string;
  revocationRegistryId: string;
  networkPassphrase: string;
  rpcUrl: string;
  simAccount: string;
}

/**
 * Factory used to create the Soroban RPC client. The default talks to
 * `config.rpcUrl`; tests can inject a deterministic fake instead.
 */
export type ServerFactory = (rpcUrl: string) => any;

export class EduchainAcademySDK {
  constructor(
    private config: ProtocolConfig,
    private serverFactory: ServerFactory = (url) => new (sorobanRpc().Server)(url),
  ) {}

  private createServer(): any {
    return this.serverFactory(this.config.rpcUrl);
  }

  private async simulate(server: any, tx: any): Promise<any> {
    try {
      return await server.simulateTransaction(tx);
    } catch (err) {
      throw new NetworkError(err);
    }
  }

  /**
   * Classify a simulation response. Soroban reports contract-level failures
   * inside the response body (as `error`) rather than by rejecting, so we map
   * those strings onto typed errors callers can branch on.
   */
  private checkSimulation(sim: any, subjectAddress?: string): void {
    if (sim === null || typeof sim !== "object") {
      throw new MalformedResponseError("Simulation returned a non-object response");
    }

    if (typeof sim.error === "string") {
      const message = sim.error;
      if (subjectAddress !== undefined && /score not computed/i.test(message)) {
        throw new ScoreNotComputedError(subjectAddress);
      }
      if (/not found|missing|does not exist|no entry|absent/i.test(message)) {
        throw new EntryNotFoundError(message);
      }
      throw new SimulationError(message);
    }

    if (sim.result === undefined) {
      throw new MalformedResponseError("Simulation returned unexpected response");
    }
  }

  private simulationRetval(sim: any): xdr.ScVal {
    const retval = sim.result?.retval;
    if (!retval) {
      throw new MalformedResponseError("No return value in simulation result");
    }
    return retval;
  }

  /**
   * Anchor a DID document on-chain by storing its IPFS CID.
   *
   * Submits a signed transaction to the identity-oracle contract. Requires the subject
   * keypair to authorize the operation.
   *
   * @param subjectKeypair - Stellar keypair of the subject (private + public key)
   * @param didDocCid - IPFS CID of the DID document (e.g. "Qm...")
   * @returns Transaction hash on successful submission
   */
  async anchorDID(subjectKeypair: any, didDocCid: string): Promise<string> {
    const server = this.createServer();
    const contract = new Contract(this.config.identityOracleId);

    const publicKey =
      subjectKeypair.publicKey instanceof Function
        ? subjectKeypair.publicKey()
        : subjectKeypair.publicKey;

    let accountData: any;
    try {
      accountData = await server.getAccount(publicKey);
    } catch (err) {
      throw new NetworkError(err);
    }
    const sourceAccount = new Account(publicKey, accountData.sequence);

    const tx = new TransactionBuilder(sourceAccount, {
      fee: BASE_FEE,
      networkPassphrase: this.config.networkPassphrase,
    })
      .addOperation(
        contract.call(
          "anchor_did",
          new Address(publicKey).toScVal(),
          nativeToScVal(didDocCid),
        ),
      )
      .setTimeout(30)
      .build();

    const sim = await this.simulate(server, tx);
    this.checkSimulation(sim);

    const preparedTx = assembleSorobanTx(tx, sim).build();
    preparedTx.sign(subjectKeypair);

    let response: any;
    try {
      response = await server.sendTransaction(preparedTx);
    } catch (err) {
      throw new NetworkError(err);
    }

    if (response.status !== "PENDING") {
      throw new SdkError(
        `Transaction submission failed: ${String(response.errorResult)}`,
      );
    }

    return response.hash;
  }

  /**
   * Issue a verifiable credential by anchoring its hash on-chain.
   *
   * Submits a signed transaction to the identity-oracle contract. Requires the issuer
   * keypair to authorize the operation. The issuer must be registered with the contract.
   *
   * @param issuerKeypair - Stellar keypair of the credential issuer
   * @param subjectAddress - Stellar G... address of the credential subject
   * @param vcHash - SHA-256 hash of the verifiable credential (Buffer or Uint8Array)
   * @returns Transaction hash on successful submission
   */
  async issueVC(
    issuerKeypair: any,
    subjectAddress: string,
    vcHash: Uint8Array,
  ): Promise<string> {
    if (!(vcHash instanceof Uint8Array) || vcHash.length !== 32) {
      throw new SdkError("vcHash must be exactly 32 bytes (a SHA-256 digest)");
    }
    const server = this.createServer();
    const contract = new Contract(this.config.identityOracleId);

    const publicKey =
      issuerKeypair.publicKey instanceof Function
        ? issuerKeypair.publicKey()
        : issuerKeypair.publicKey;

    let accountData: any;
    try {
      accountData = await server.getAccount(publicKey);
    } catch (err) {
      throw new NetworkError(err);
    }
    const sourceAccount = new Account(publicKey, accountData.sequence);

    const hashScVal = nativeToScVal(new Uint8Array(vcHash), { type: "bytes" });

    const tx = new TransactionBuilder(sourceAccount, {
      fee: BASE_FEE,
      networkPassphrase: this.config.networkPassphrase,
    })
      .addOperation(
        contract.call(
          "anchor_vc",
          new Address(publicKey).toScVal(),
          new Address(subjectAddress).toScVal(),
          hashScVal,
        ),
      )
      .setTimeout(30)
      .build();

    const sim = await this.simulate(server, tx);
    this.checkSimulation(sim);

    const preparedTx = assembleSorobanTx(tx, sim).build();
    preparedTx.sign(issuerKeypair);

    let response: any;
    try {
      response = await server.sendTransaction(preparedTx);
    } catch (err) {
      throw new NetworkError(err);
    }

    if (response.status !== "PENDING") {
      throw new SdkError(
        `Transaction submission failed: ${String(response.errorResult)}`,
      );
    }

    return response.hash;
  }

  /**
   * Revoke a previously issued verifiable credential.
   *
   * Submits a signed transaction to the revocation-registry contract. Requires
   * the issuer keypair to authorize the operation.
   *
   * @param issuerKeypair - Stellar keypair of the credential issuer
   * @param vcHash - SHA-256 hash of the verifiable credential (32 bytes)
   * @returns Transaction hash on successful submission
   */
  async revokeVC(issuerKeypair: any, vcHash: Uint8Array): Promise<string> {
    if (!(vcHash instanceof Uint8Array) || vcHash.length !== 32) {
      throw new SdkError("vcHash must be exactly 32 bytes (a SHA-256 digest)");
    }
    const server = this.createServer();
    const contract = new Contract(this.config.revocationRegistryId);

    const publicKey =
      issuerKeypair.publicKey instanceof Function
        ? issuerKeypair.publicKey()
        : issuerKeypair.publicKey;

    let accountData: any;
    try {
      accountData = await server.getAccount(publicKey);
    } catch (err) {
      throw new NetworkError(err);
    }
    const sourceAccount = new Account(publicKey, accountData.sequence);

    const hashScVal = nativeToScVal(new Uint8Array(vcHash), { type: "bytes" });

    const tx = new TransactionBuilder(sourceAccount, {
      fee: BASE_FEE,
      networkPassphrase: this.config.networkPassphrase,
    })
      .addOperation(
        contract.call("revoke", new Address(publicKey).toScVal(), hashScVal),
      )
      .setTimeout(30)
      .build();

    const sim = await this.simulate(server, tx);
    this.checkSimulation(sim);

    const preparedTx = assembleSorobanTx(tx, sim).build();
    preparedTx.sign(issuerKeypair);

    let response: any;
    try {
      response = await server.sendTransaction(preparedTx);
    } catch (err) {
      throw new NetworkError(err);
    }

    if (response.status !== "PENDING") {
      throw new SdkError(
        `Transaction submission failed: ${String(response.errorResult)}`,
      );
    }

    return response.hash;
  }

  /**
   * Fetch the on-chain ScoreRecord for a subject address from the credit-oracle.
   *
   * Uses a read-only simulation (no signing required) against the configured RPC endpoint.
   *
   * @param subjectAddress - Stellar G... address of the subject
   * @returns Parsed ScoreRecord
   * @throws {ScoreNotComputedError} If the score has not been computed for this address
   * @throws {EntryNotFoundError} If the RPC reports the score entry is missing
   * @throws {MalformedResponseError} If the RPC response cannot be parsed
   * @throws {NetworkError} If the RPC endpoint cannot be reached
   */
  async getScore(subjectAddress: string): Promise<ScoreRecord> {
    const server = this.createServer();
    const contract = new Contract(this.config.creditOracleId);

    const sourceAccount = new Account(this.config.simAccount, "0");
    const tx = new TransactionBuilder(sourceAccount, {
      fee: BASE_FEE,
      networkPassphrase: this.config.networkPassphrase,
    })
      .addOperation(
        contract.call("get_score", new Address(subjectAddress).toScVal()),
      )
      .setTimeout(30)
      .build();

    const sim = await this.simulate(server, tx);
    this.checkSimulation(sim, subjectAddress);

    return parseScoreRecord(this.simulationRetval(sim), subjectAddress);
  }

  /**
   * Verify that a specific VC hash is valid and not revoked for the given subject.
   *
   * Uses a read-only simulation against the identity-oracle contract.
   *
   * @param subjectAddress - Stellar G... address of the subject
   * @param vcHash - SHA-256 hash of the credential (Buffer or Uint8Array)
   * @returns true if the credential is valid and not revoked
   */
  async verifyVC(subjectAddress: string, vcHash: Uint8Array): Promise<boolean> {
    if (vcHash.length !== 32) {
      throw new SdkError("vcHash must be exactly 32 bytes");
    }

    const server = this.createServer();
    const contract = new Contract(this.config.identityOracleId);

    const sourceAccount = new Account(this.config.simAccount, "0");
    const hashScVal = nativeToScVal(new Uint8Array(vcHash), { type: "bytes" });

    const tx = new TransactionBuilder(sourceAccount, {
      fee: BASE_FEE,
      networkPassphrase: this.config.networkPassphrase,
    })
      .addOperation(
        contract.call(
          "verify_vc",
          new Address(subjectAddress).toScVal(),
          hashScVal,
        ),
      )
      .setTimeout(30)
      .build();

    const sim = await this.simulate(server, tx);
    this.checkSimulation(sim);

    const retval = this.simulationRetval(sim);
    let result: unknown;
    try {
      result = scValToNative(retval);
    } catch (err) {
      throw new MalformedResponseError("verify_vc returned an undecodable value");
    }

    if (typeof result !== "boolean") {
      throw new MalformedResponseError("verify_vc returned a non-boolean result");
    }

    return result;
  }

  /**
   * Check if a subject address has at least one non-revoked verifiable credential.
   *
   * Uses a read-only simulation against the identity-oracle contract.
   *
   * @param subjectAddress - Stellar G... address of the subject
   * @returns true if subject has at least one non-revoked credential
   */
  async isVerified(subjectAddress: string): Promise<boolean> {
    const server = this.createServer();
    const contract = new Contract(this.config.identityOracleId);

    const sourceAccount = new Account(this.config.simAccount, "0");
    const tx = new TransactionBuilder(sourceAccount, {
      fee: BASE_FEE,
      networkPassphrase: this.config.networkPassphrase,
    })
      .addOperation(
        contract.call("is_verified", new Address(subjectAddress).toScVal()),
      )
      .setTimeout(30)
      .build();

    const sim = await this.simulate(server, tx);
    this.checkSimulation(sim);

    const retval = this.simulationRetval(sim);
    let result: unknown;
    try {
      result = scValToNative(retval);
    } catch (err) {
      throw new MalformedResponseError("is_verified returned an undecodable value");
    }

    if (typeof result !== "boolean") {
      throw new MalformedResponseError("is_verified returned a non-boolean result");
    }

    return result;
  }
}

/** Base class for every error raised by this SDK. */
export class SdkError extends Error {
  constructor(message: string) {
    super(message);
    this.name = new.target.name;
    Object.setPrototypeOf(this, new.target.prototype);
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

/** The RPC response did not match the shape the SDK expects. */
export class MalformedResponseError extends SdkError {
  constructor(detail: string) {
    super(`Malformed RPC response: ${detail}`);
  }
}

/** Thrown when get_score is called for an address that has no computed score yet. */
export class ScoreNotComputedError extends SimulationError {
  constructor(address: string) {
    super(`score not computed for address: ${address}`);
  }
}

function numericField(value: unknown, field: string): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    throw new MalformedResponseError(`${field} is not a finite number`);
  }
  return parsed;
}

/**
 * Parse a Soroban ScVal representing an Option<ScoreRecord>.
 * Returns the ScoreRecord if Some, throws ScoreNotComputedError if None.
 */
function parseScoreRecord(scVal: xdr.ScVal, subjectAddress: string): ScoreRecord {
  let native: unknown;
  try {
    native = scValToNative(scVal);
  } catch (err) {
    throw new MalformedResponseError("get_score returned an undecodable value");
  }

  // Option::None is represented as null/undefined by scValToNative.
  if (native === null || native === undefined) {
    throw new ScoreNotComputedError(subjectAddress);
  }

  if (typeof native !== "object" || Array.isArray(native)) {
    throw new MalformedResponseError("get_score returned a non-struct value");
  }

  const raw = native as Record<string, unknown>;
  const required = [
    "score",
    "last_updated",
    "vc_count",
    "repayment_rate",
    "tx_volume_30d",
  ];
  for (const field of required) {
    if (!Object.prototype.hasOwnProperty.call(raw, field)) {
      throw new MalformedResponseError(
        `get_score result is missing field: ${field}`,
      );
    }
  }

  let txVolume30d: bigint;
  try {
    txVolume30d = BigInt(raw["tx_volume_30d"] as any);
  } catch (err) {
    throw new MalformedResponseError(
      "tx_volume_30d is not a bigint-compatible value",
    );
  }

  return {
    score: numericField(raw["score"], "score"),
    lastUpdated: numericField(raw["last_updated"], "last_updated"),
    vcCount: numericField(raw["vc_count"], "vc_count"),
    repaymentRate: numericField(raw["repayment_rate"], "repayment_rate"),
    txVolume30d,
  };
}

export default EduchainAcademySDK;
