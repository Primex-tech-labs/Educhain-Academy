import { StrKey } from "@stellar/stellar-sdk";
import { ValidationError } from "./errors";

export const DEFAULT_SIM_ACCOUNT =
  "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";
export const MAX_VC_HISTORY_LIMIT = 100;

export interface ProtocolConfig {
  identityOracleId: string;
  creditOracleId: string;
  revocationRegistryId: string;
  networkPassphrase: string;
  rpcUrl: string;
  simAccount?: string;
}

export interface SignerKeypair {
  publicKey: string | (() => string);
  sign: (tx: any) => void;
}

export function validateAccountAddress(address: string, label = "address"): string {
  if (typeof address !== "string" || !StrKey.isValidEd25519PublicKey(address)) {
    throw new ValidationError(`${label} must be a valid Stellar G... public key`);
  }
  return address;
}

export function validateContractId(contractId: string, label = "contractId"): string {
  if (typeof contractId !== "string" || !StrKey.isValidContract(contractId)) {
    throw new ValidationError(`${label} must be a valid Soroban C... contract ID`);
  }
  return contractId;
}

export function validateProtocolConfig(config: ProtocolConfig): Required<ProtocolConfig> {
  if (!config || typeof config !== "object") {
    throw new ValidationError("config object is required");
  }
  validateContractId(config.identityOracleId, "identityOracleId");
  validateContractId(config.creditOracleId, "creditOracleId");
  validateContractId(config.revocationRegistryId, "revocationRegistryId");
  if (typeof config.networkPassphrase !== "string" || !config.networkPassphrase.trim()) {
    throw new ValidationError("networkPassphrase must be a non-empty string");
  }
  if (typeof config.rpcUrl !== "string" || !config.rpcUrl.trim()) {
    throw new ValidationError("rpcUrl must be a non-empty string");
  }
  const simAccount = config.simAccount ?? DEFAULT_SIM_ACCOUNT;
  validateAccountAddress(simAccount, "simAccount");
  return { ...config, simAccount };
}

export function validateSigner(
  signer: unknown,
  label = "keypair",
): { publicKey: string; signer: SignerKeypair } {
  if (!signer || typeof signer !== "object") {
    throw new ValidationError(`${label} must be a Stellar Keypair or signer object`);
  }
  const candidate = signer as Partial<SignerKeypair>;
  if (typeof candidate.sign !== "function") {
    throw new ValidationError(`${label} must implement sign(tx)`);
  }
  const pub =
    typeof candidate.publicKey === "function"
      ? candidate.publicKey()
      : candidate.publicKey;
  validateAccountAddress(String(pub ?? ""), `${label}.publicKey`);
  return { publicKey: String(pub), signer: candidate as SignerKeypair };
}

function utf8ByteLength(input: string): number {
  let bytes = 0;
  for (const ch of input) {
    const code = ch.codePointAt(0) ?? 0;
    bytes += code <= 0x7f ? 1 : code <= 0x7ff ? 2 : code <= 0xffff ? 3 : 4;
  }
  return bytes;
}

export function validateDidCid(didDocCid: string): string {
  if (typeof didDocCid !== "string") {
    throw new ValidationError("didDocCid must be a string");
  }
  const byteLen = utf8ByteLength(didDocCid);
  if (byteLen < 7 || byteLen > 256) {
    throw new ValidationError("didDocCid must be between 7 and 256 bytes");
  }
  if (
    !didDocCid.startsWith("ipfs://") &&
    !didDocCid.startsWith("bafy") &&
    !didDocCid.startsWith("Qm")
  ) {
    throw new ValidationError(
      'didDocCid must start with a valid IPFS CID prefix ("ipfs://", "bafy", or "Qm")',
    );
  }
  return didDocCid;
}

export function validateVcHash(vcHash: Uint8Array, label = "vcHash"): Uint8Array {
  if (!(vcHash instanceof Uint8Array) || vcHash.length !== 32) {
    throw new ValidationError(`${label} must be exactly 32 bytes (a SHA-256 digest)`);
  }
  return new Uint8Array(vcHash);
}

export function validateVcHashBatch(vcHashes: Uint8Array[]): Uint8Array[] {
  if (!Array.isArray(vcHashes) || vcHashes.length === 0) {
    throw new ValidationError("vcHashes must be a non-empty array of 32-byte hashes");
  }
  return vcHashes.map((hash, idx) => validateVcHash(hash, `vcHashes[${idx}]`));
}

export function validateHistoryPage(
  start: number,
  limit: number,
): { start: number; limit: number } {
  if (!Number.isInteger(start) || start < 0) {
    throw new ValidationError("start must be a non-negative integer");
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_VC_HISTORY_LIMIT) {
    throw new ValidationError(`limit must be an integer between 1 and ${MAX_VC_HISTORY_LIMIT}`);
  }
  return { start, limit };
}
