import { scValToNative, xdr } from "@stellar/stellar-sdk";
import { MalformedResponseError, ScoreNotComputedError } from "./errors";

export interface ScoreRecord {
  score: number;
  lastUpdated: number;
  vcCount: number;
  repaymentRate: number;
  txVolume30d: bigint;
}

export interface VCRecord {
  vcHash: Uint8Array;
  issuer: string;
  anchoredAt: number;
  revoked: boolean;
}

export interface ScoringWeights {
  vcWeight: number;
  txWeight: number;
  repaymentWeight: number;
}

function numericField(value: unknown, field: string): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    throw new MalformedResponseError(`${field} is not a finite number`);
  }
  return parsed;
}

export function parseBoolean(scVal: xdr.ScVal, methodName: string): boolean {
  let result: unknown;
  try {
    result = scValToNative(scVal);
  } catch {
    throw new MalformedResponseError(`${methodName} returned an undecodable value`);
  }
  if (typeof result !== "boolean") {
    throw new MalformedResponseError(`${methodName} returned a non-boolean result`);
  }
  return result;
}

export function parseU32(scVal: xdr.ScVal, methodName: string): number {
  let result: unknown;
  try {
    result = scValToNative(scVal);
  } catch {
    throw new MalformedResponseError(`${methodName} returned an undecodable value`);
  }
  if (typeof result !== "number" && typeof result !== "bigint") {
    throw new MalformedResponseError(`${methodName} returned a non-numeric result`);
  }
  const num = Number(result);
  if (!Number.isInteger(num) || num < 0) {
    throw new MalformedResponseError(`${methodName} returned an invalid u32`);
  }
  return num;
}

export function parseScoreRecord(
  scVal: xdr.ScVal,
  subjectAddress: string,
): ScoreRecord {
  let native: unknown;
  try {
    native = scValToNative(scVal);
  } catch {
    throw new MalformedResponseError("get_score returned an undecodable value");
  }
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
  } catch {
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

export function parseVCRecordList(scVal: xdr.ScVal): VCRecord[] {
  let native: unknown;
  try {
    native = scValToNative(scVal);
  } catch {
    throw new MalformedResponseError("get_vc_history returned an undecodable value");
  }
  if (!Array.isArray(native)) {
    throw new MalformedResponseError("get_vc_history returned a non-array value");
  }
  return native.map((item, idx) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw new MalformedResponseError(`get_vc_history[${idx}] is not a struct`);
    }
    const raw = item as Record<string, unknown>;
    const hashVal = raw["vc_hash"];
    if (!(hashVal instanceof Uint8Array) || hashVal.length !== 32) {
      throw new MalformedResponseError(`get_vc_history[${idx}].vc_hash is not 32 bytes`);
    }
    if (typeof raw["issuer"] !== "string" || !raw["issuer"]) {
      throw new MalformedResponseError(`get_vc_history[${idx}].issuer is missing`);
    }
    if (typeof raw["revoked"] !== "boolean") {
      throw new MalformedResponseError(`get_vc_history[${idx}].revoked is not boolean`);
    }
    return {
      vcHash: new Uint8Array(hashVal),
      issuer: raw["issuer"],
      anchoredAt: numericField(raw["anchored_at"], `get_vc_history[${idx}].anchored_at`),
      revoked: raw["revoked"],
    };
  });
}

export function parseScoringWeights(scVal: xdr.ScVal): ScoringWeights {
  let native: unknown;
  try {
    native = scValToNative(scVal);
  } catch {
    throw new MalformedResponseError("get_scoring_weights returned an undecodable value");
  }
  if (!native || typeof native !== "object" || Array.isArray(native)) {
    throw new MalformedResponseError("get_scoring_weights returned a non-struct value");
  }
  const raw = native as Record<string, unknown>;
  for (const field of ["vc_weight", "tx_weight", "repayment_weight"]) {
    if (!Object.prototype.hasOwnProperty.call(raw, field)) {
      throw new MalformedResponseError(`get_scoring_weights missing field: ${field}`);
    }
  }
  return {
    vcWeight: numericField(raw["vc_weight"], "vc_weight"),
    txWeight: numericField(raw["tx_weight"], "tx_weight"),
    repaymentWeight: numericField(raw["repayment_weight"], "repayment_weight"),
  };
}
