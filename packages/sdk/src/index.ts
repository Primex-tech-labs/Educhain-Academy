import {
  Account,
  Address,
  BASE_FEE,
  Contract,
  TransactionBuilder,
  nativeToScVal,
  xdr,
} from "@stellar/stellar-sdk";
import * as StellarSdkNamespace from "@stellar/stellar-sdk";
import {
  ContractAuthError,
  EntryNotFoundError,
  MalformedResponseError,
  NetworkError,
  ScoreNotComputedError,
  SdkError,
  SimulationError,
  SubmissionError,
  ValidationError,
} from "./errors";
import {
  type ScoreRecord,
  type ScoringWeights,
  type VCRecord,
  parseBoolean,
  parseScoreRecord,
  parseScoringWeights,
  parseU32,
  parseVCRecordList,
} from "./parsers";
import {
  DEFAULT_SIM_ACCOUNT,
  MAX_VC_HISTORY_LIMIT,
  type ProtocolConfig,
  type SignerKeypair,
  validateAccountAddress,
  validateDidCid,
  validateHistoryPage,
  validateProtocolConfig,
  validateSigner,
  validateVcHash,
  validateVcHashBatch,
} from "./validation";

function sorobanRpc(): any {
  const sdk: any = StellarSdkNamespace;
  return sdk.rpc ?? sdk.Soroban ?? sdk.SorobanRpc;
}

export const MIN_SCORE = 300;
export const MAX_SCORE = 850;

export type ServerFactory = (rpcUrl: string) => any;

export {
  ContractAuthError,
  DEFAULT_SIM_ACCOUNT,
  EntryNotFoundError,
  MAX_VC_HISTORY_LIMIT,
  MalformedResponseError,
  NetworkError,
  type ProtocolConfig,
  type ScoreRecord,
  ScoreNotComputedError,
  type ScoringWeights,
  SdkError,
  type SignerKeypair,
  SimulationError,
  SubmissionError,
  type VCRecord,
  ValidationError,
};

export class EduchainAcademySDK {
  private readonly config: Required<ProtocolConfig>;

  constructor(
    config: ProtocolConfig,
    private serverFactory: ServerFactory = (url) =>
      new (sorobanRpc().Server)(url),
  ) {
    this.config = validateProtocolConfig(config);
  }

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

  private checkSimulation(sim: any, subjectAddress?: string): void {
    if (sim === null || typeof sim !== "object") {
      throw new MalformedResponseError("Simulation returned a non-object response");
    }
    if (typeof sim.error === "string") {
      const message = sim.error;
      if (subjectAddress !== undefined && /score not computed/i.test(message)) {
        throw new ScoreNotComputedError(subjectAddress);
      }
      if (/not authorized|unregistered|issuer not registered|Error\(Contract,\s*#(?:2|3)\)/i.test(message)) {
        throw new ContractAuthError(message);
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

  private async readCall(contractId: string, method: string, args: xdr.ScVal[], subjectAddress?: string): Promise<xdr.ScVal> {
    const server = this.createServer();
    const contract = new Contract(contractId);
    const sourceAccount = new Account(this.config.simAccount, "0");
    const tx = new TransactionBuilder(sourceAccount, {
      fee: BASE_FEE,
      networkPassphrase: this.config.networkPassphrase,
    })
      .addOperation(contract.call(method, ...args))
      .setTimeout(30)
      .build();

    const sim = await this.simulate(server, tx);
    this.checkSimulation(sim, subjectAddress);
    return this.simulationRetval(sim);
  }

  private async writeCall(
    contractId: string,
    signerInput: unknown,
    signerLabel: string,
    method: string,
    argsBuilder: (publicKey: string) => xdr.ScVal[],
  ): Promise<string> {
    const { publicKey, signer } = validateSigner(signerInput, signerLabel);
    const args = argsBuilder(publicKey);
    const server = this.createServer();
    const contract = new Contract(contractId);

    let accountData: any;
    try {
      accountData = await server.getAccount(publicKey);
    } catch (err) {
      throw new NetworkError(err);
    }
    const sourceAccount = new Account(publicKey, String(accountData.sequence));

    const tx = new TransactionBuilder(sourceAccount, {
      fee: BASE_FEE,
      networkPassphrase: this.config.networkPassphrase,
    })
      .addOperation(contract.call(method, ...args))
      .setTimeout(30)
      .build();

    const sim = await this.simulate(server, tx);
    this.checkSimulation(sim);

    const rpcApi = sorobanRpc()?.Api;
    const preparedTx = rpcApi?.assembleTransaction
      ? rpcApi.assembleTransaction(tx, sim).build()
      : tx;
    preparedTx.sign(signer as any);

    let response: any;
    try {
      response = await server.sendTransaction(preparedTx);
    } catch (err) {
      throw new NetworkError(err);
    }
    if (!response || response.status !== "PENDING") {
      throw new SubmissionError(
        String(response?.status ?? "UNKNOWN"),
        response?.errorResult ?? "missing errorResult",
      );
    }
    return String(response.hash);
  }

  /** Anchor a DID document on-chain by storing its validated IPFS CID. */
  async anchorDID(subjectKeypair: SignerKeypair, didDocCid: string): Promise<string> {
    const validatedCid = validateDidCid(didDocCid);
    return this.writeCall(
      this.config.identityOracleId,
      subjectKeypair,
      "subjectKeypair",
      "anchor_did",
      (pub) => [
        new Address(pub).toScVal(),
        nativeToScVal(validatedCid, { type: "string" }),
      ],
    );
  }

  /** Register a trusted credential issuer on the identity-oracle contract (admin only). */
  async registerIssuer(adminKeypair: SignerKeypair, issuerAddress: string): Promise<string> {
    validateAccountAddress(issuerAddress, "issuerAddress");
    return this.writeCall(
      this.config.identityOracleId,
      adminKeypair,
      "adminKeypair",
      "register_issuer",
      (adminPub) => [
        new Address(adminPub).toScVal(),
        new Address(issuerAddress).toScVal(),
      ],
    );
  }

  /** Deregister a trusted credential issuer on the identity-oracle contract (admin only). */
  async deregisterIssuer(adminKeypair: SignerKeypair, issuerAddress: string): Promise<string> {
    validateAccountAddress(issuerAddress, "issuerAddress");
    return this.writeCall(
      this.config.identityOracleId,
      adminKeypair,
      "adminKeypair",
      "deregister_issuer",
      (adminPub) => [
        new Address(adminPub).toScVal(),
        new Address(issuerAddress).toScVal(),
      ],
    );
  }

  /** Anchor a 32-byte verifiable credential SHA-256 hash on the identity-oracle contract. */
  async issueVC(
    issuerKeypair: SignerKeypair,
    subjectAddress: string,
    vcHash: Uint8Array,
  ): Promise<string> {
    validateAccountAddress(subjectAddress, "subjectAddress");
    const hashBytes = validateVcHash(vcHash, "vcHash");
    return this.writeCall(
      this.config.identityOracleId,
      issuerKeypair,
      "issuerKeypair",
      "anchor_vc",
      (issuerPub) => [
        new Address(issuerPub).toScVal(),
        new Address(subjectAddress).toScVal(),
        nativeToScVal(hashBytes, { type: "bytes" }),
      ],
    );
  }

  /** Mark a previously anchored VC as revoked on the identity-oracle contract. */
  async markVCRevoked(
    issuerKeypair: SignerKeypair,
    subjectAddress: string,
    vcHash: Uint8Array,
  ): Promise<string> {
    validateAccountAddress(subjectAddress, "subjectAddress");
    const hashBytes = validateVcHash(vcHash, "vcHash");
    return this.writeCall(
      this.config.identityOracleId,
      issuerKeypair,
      "issuerKeypair",
      "mark_vc_revoked",
      (issuerPub) => [
        new Address(issuerPub).toScVal(),
        new Address(subjectAddress).toScVal(),
        nativeToScVal(hashBytes, { type: "bytes" }),
      ],
    );
  }

  /** Revoke a single verifiable credential on the revocation-registry contract. */
  async revokeVC(issuerKeypair: SignerKeypair, vcHash: Uint8Array): Promise<string> {
    const hashBytes = validateVcHash(vcHash, "vcHash");
    return this.writeCall(
      this.config.revocationRegistryId,
      issuerKeypair,
      "issuerKeypair",
      "revoke",
      (issuerPub) => [
        new Address(issuerPub).toScVal(),
        nativeToScVal(hashBytes, { type: "bytes" }),
      ],
    );
  }

  /** Revoke multiple verifiable credentials in one transaction on revocation-registry. */
  async batchRevokeVCs(
    issuerKeypair: SignerKeypair,
    vcHashes: Uint8Array[],
  ): Promise<string> {
    const hashes = validateVcHashBatch(vcHashes);
    const vecScVal = xdr.ScVal.scvVec(
      hashes.map((h) => nativeToScVal(h, { type: "bytes" })),
    );
    return this.writeCall(
      this.config.revocationRegistryId,
      issuerKeypair,
      "issuerKeypair",
      "batch_revoke",
      (issuerPub) => [new Address(issuerPub).toScVal(), vecScVal],
    );
  }

  /** Check whether a 32-byte credential hash is revoked in the revocation-registry. */
  async isRevoked(vcHash: Uint8Array): Promise<boolean> {
    const hashBytes = validateVcHash(vcHash, "vcHash");
    const retval = await this.readCall(
      this.config.revocationRegistryId,
      "is_revoked",
      [nativeToScVal(hashBytes, { type: "bytes" })],
    );
    return parseBoolean(retval, "is_revoked");
  }

  /** Verify that a specific VC hash is anchored and non-revoked for `subjectAddress`. */
  async verifyVC(subjectAddress: string, vcHash: Uint8Array): Promise<boolean> {
    validateAccountAddress(subjectAddress, "subjectAddress");
    const hashBytes = validateVcHash(vcHash, "vcHash");
    const retval = await this.readCall(
      this.config.identityOracleId,
      "verify_vc",
      [
        new Address(subjectAddress).toScVal(),
        nativeToScVal(hashBytes, { type: "bytes" }),
      ],
    );
    return parseBoolean(retval, "verify_vc");
  }

  /** Check whether `subjectAddress` holds at least one non-revoked credential. */
  async isVerified(subjectAddress: string): Promise<boolean> {
    validateAccountAddress(subjectAddress, "subjectAddress");
    const retval = await this.readCall(
      this.config.identityOracleId,
      "is_verified",
      [new Address(subjectAddress).toScVal()],
    );
    return parseBoolean(retval, "is_verified");
  }

  /** Return the total number of anchored VC records (including revoked) for `subjectAddress`. */
  async getVCCount(subjectAddress: string): Promise<number> {
    validateAccountAddress(subjectAddress, "subjectAddress");
    const retval = await this.readCall(
      this.config.identityOracleId,
      "get_vc_count",
      [new Address(subjectAddress).toScVal()],
    );
    return parseU32(retval, "get_vc_count");
  }

  /** Return the number of active (non-revoked) VC records for `subjectAddress`. */
  async getActiveVCCount(subjectAddress: string): Promise<number> {
    validateAccountAddress(subjectAddress, "subjectAddress");
    const retval = await this.readCall(
      this.config.identityOracleId,
      "get_active_vc_count",
      [new Address(subjectAddress).toScVal()],
    );
    return parseU32(retval, "get_active_vc_count");
  }

  /** Fetch a paginated list of anchored `VCRecord` entries for `subjectAddress`. */
  async getVCHistory(
    subjectAddress: string,
    start = 0,
    limit = 20,
  ): Promise<VCRecord[]> {
    validateAccountAddress(subjectAddress, "subjectAddress");
    const page = validateHistoryPage(start, limit);
    const retval = await this.readCall(
      this.config.identityOracleId,
      "get_vc_history",
      [
        new Address(subjectAddress).toScVal(),
        nativeToScVal(page.start, { type: "u32" }),
        nativeToScVal(page.limit, { type: "u32" }),
      ],
    );
    return parseVCRecordList(retval);
  }

  /** Fetch the on-chain `ScoreRecord` for `subjectAddress` from the credit-oracle. */
  async getScore(subjectAddress: string): Promise<ScoreRecord> {
    validateAccountAddress(subjectAddress, "subjectAddress");
    const retval = await this.readCall(
      this.config.creditOracleId,
      "get_score",
      [new Address(subjectAddress).toScVal()],
      subjectAddress,
    );
    return parseScoreRecord(retval, subjectAddress);
  }

  /** Trigger on-chain Skill Score computation and persistence on the credit-oracle. */
  async computeScore(
    callerKeypair: SignerKeypair,
    subjectAddress: string,
  ): Promise<string> {
    validateAccountAddress(subjectAddress, "subjectAddress");
    return this.writeCall(
      this.config.creditOracleId,
      callerKeypair,
      "callerKeypair",
      "compute_score",
      () => [new Address(subjectAddress).toScVal()],
    );
  }

  /** Fetch the active `ScoringWeights` from the credit-oracle contract. */
  async getScoringWeights(): Promise<ScoringWeights> {
    const retval = await this.readCall(
      this.config.creditOracleId,
      "get_scoring_weights",
      [],
    );
    return parseScoringWeights(retval);
  }
}

export default EduchainAcademySDK;
