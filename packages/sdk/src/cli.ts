#!/usr/bin/env node
import { Keypair, StrKey, hash as sha256 } from "@stellar/stellar-sdk";
import {
  EduchainAcademySDK,
  ProtocolConfig,
  SdkError,
  ServerFactory,
} from "./index";

declare const require: (id: string) => any;
declare const module: { parent?: unknown };
declare const process: {
  argv: string[];
  env: Record<string, string | undefined>;
  cwd(): string;
  stdout: { write(chunk: string): void };
  stderr: { write(chunk: string): void };
  exitCode?: number;
};

export const TESTNET_RPC_URL = "https://soroban-testnet.stellar.org";
export const TESTNET_PASSPHRASE = "Test SDF Network ; September 2015";
const DEFAULT_SIM_ACCOUNT = StrKey.encodeEd25519PublicKey(new Uint8Array(32));
const PLACEHOLDER_CONTRACT = StrKey.encodeContract(new Uint8Array(32));

export interface CliIo {
  stdout: (text: string) => void;
  stderr: (text: string) => void;
  env: Record<string, string | undefined>;
  cwd: string;
}

export interface CliDeps {
  serverFactory?: ServerFactory;
  readFile?: (filePath: string) => string;
}

export function redactSecrets(input: string, extraSecret?: string): string {
  let out = String(input ?? "").replace(/\bS[A-Z2-7]{55}\b/g, "S...[REDACTED]");
  if (extraSecret && extraSecret.length >= 8) {
    out = out.split(extraSecret).join("[REDACTED]");
  }
  return out;
}

export const HELP_TEXT = [
  "Educhain Academy Protocol CLI (Stellar Testnet)",
  "",
  "Usage:",
  "  educhain-cli <command> [options]",
  "",
  "Commands:",
  "  did:create   Anchor a learner DID document IPFS CID on identity-oracle",
  "  vc:issue     Issue and anchor a 32-byte verifiable credential SHA-256 hash",
  "  vc:revoke    Revoke a 32-byte verifiable credential hash on revocation-registry",
  "  score:read   Read a learner's on-chain Skill Score from credit-oracle",
  "",
  "Options:",
  "  --cid <cid>                    IPFS CID for did:create (e.g. Qm... or bafy...)",
  "  --subject <G...>               Learner Stellar G... public address",
  "  --hash <64-hex>                32-byte SHA-256 credential digest in hex",
  "  --vc <string>                  Raw credential payload to SHA-256 hash when --hash is omitted",
  "  --key <seed>                   Stellar signer seed (or set STELLAR_SECRET_KEY env var)",
  "  --identity-oracle <C...>       Identity oracle contract ID (or IDENTITY_ORACLE_ID)",
  "  --credit-oracle <C...>         Credit oracle contract ID (or CREDIT_ORACLE_ID)",
  "  --revocation-registry <C...>   Revocation registry contract ID (or REVOCATION_REGISTRY_ID)",
  "  --deployments <path>           Path to deployments JSON (default: ./deployments.testnet.json)",
  "  --rpc-url <url>                Soroban RPC URL (default: https://soroban-testnet.stellar.org)",
  "  --network-passphrase <text>    Stellar network passphrase (default: Testnet)",
  "  --json                         Emit machine-readable JSON output",
  "  -h, --help                     Show this help message",
].join("\n");

interface ParsedArgs {
  command: string | null;
  positionals: string[];
  flags: Record<string, string | boolean>;
}

const BOOLEAN_FLAGS = new Set(["help", "h", "json"]);

export function parseArgs(argv: string[]): ParsedArgs {
  const flags: Record<string, string | boolean> = {};
  const positionals: string[] = [];
  let command: string | null = null;

  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === "-h" || token === "--help") {
      flags.help = true;
      continue;
    }
    if (token.startsWith("--")) {
      const eq = token.indexOf("=");
      const rawName = eq === -1 ? token.slice(2) : token.slice(2, eq);
      if (BOOLEAN_FLAGS.has(rawName)) {
        flags[rawName] = eq === -1 ? true : token.slice(eq + 1) !== "false";
        continue;
      }
      const next = eq === -1 ? argv[++i] : token.slice(eq + 1);
      if (next === undefined || (eq === -1 && next.startsWith("--"))) {
        throw new SdkError(`Option --${rawName} requires a value`);
      }
      flags[rawName] = next;
      continue;
    }
    if (!command) command = token;
    else positionals.push(token);
  }
  return { command, positionals, flags };
}

function utf8Bytes(text: string): Uint8Array {
  const encoded = encodeURIComponent(text);
  const bytes: number[] = [];
  for (let i = 0; i < encoded.length; i++) {
    if (encoded[i] === "%") {
      bytes.push(parseInt(encoded.slice(i + 1, i + 3), 16));
      i += 2;
    } else {
      bytes.push(encoded.charCodeAt(i));
    }
  }
  return new Uint8Array(bytes);
}

export function bytesToHex(bytes: Uint8Array): string {
  let hex = "";
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, "0");
  }
  return hex;
}

export function resolveVcHash(hashFlag?: string, vcPayload?: string): Uint8Array {
  if (hashFlag) {
    const cleaned = hashFlag.trim().replace(/^0x/i, "");
    if (!/^[0-9a-fA-F]{64}$/.test(cleaned)) {
      throw new SdkError("--hash must be a 64-character hexadecimal SHA-256 digest (32 bytes)");
    }
    const out = new Uint8Array(32);
    for (let i = 0; i < 32; i++) {
      out[i] = parseInt(cleaned.slice(i * 2, i * 2 + 2), 16);
    }
    return out;
  }
  if (vcPayload) {
    return new Uint8Array(sha256(utf8Bytes(vcPayload) as any));
  }
  throw new SdkError("Provide --hash <64-hex> or --vc <payload>");
}

function stringFlag(flags: Record<string, string | boolean>, key: string): string | undefined {
  const val = flags[key];
  return typeof val === "string" ? val : undefined;
}

function resolveSigner(flags: Record<string, string | boolean>, env: Record<string, string | undefined>): { keypair: Keypair; rawSeed: string } {
  const seed = (stringFlag(flags, "key") ?? env.STELLAR_SECRET_KEY ?? env.EDUCHAIN_SECRET_KEY ?? "").trim();
  if (!seed) {
    throw new SdkError("Missing Stellar signer seed: pass --key or set STELLAR_SECRET_KEY");
  }
  if (!StrKey.isValidEd25519SecretSeed(seed)) {
    throw new SdkError("Invalid Stellar signer seed format (expected 56-character S... Ed25519 seed)");
  }
  return { keypair: Keypair.fromSecret(seed), rawSeed: seed };
}

function readDeploymentContracts(
  deploymentsPath: string,
  readFile: (p: string) => string,
): Record<string, string | null> {
  try {
    const parsed = JSON.parse(readFile(deploymentsPath));
    return parsed && typeof parsed.contracts === "object" && parsed.contracts ? parsed.contracts : {};
  } catch {
    return {};
  }
}

function resolveProtocolConfig(
  command: string,
  flags: Record<string, string | boolean>,
  io: CliIo,
  deps: CliDeps,
): ProtocolConfig {
  const fsMod = require("node:fs");
  const pathMod = require("node:path");
  const readFile = deps.readFile ?? ((p: string) => fsMod.readFileSync(p, "utf8"));
  const deploymentsFile = stringFlag(flags, "deployments") ?? pathMod.resolve(io.cwd, "deployments.testnet.json");
  const deployed = readDeploymentContracts(deploymentsFile, readFile);

  const identityId = stringFlag(flags, "identity-oracle") ?? io.env.IDENTITY_ORACLE_ID ?? deployed["identity-oracle"] ?? "";
  const creditId = stringFlag(flags, "credit-oracle") ?? io.env.CREDIT_ORACLE_ID ?? deployed["credit-oracle"] ?? "";
  const revocationId = stringFlag(flags, "revocation-registry") ?? io.env.REVOCATION_REGISTRY_ID ?? deployed["revocation-registry"] ?? "";

  const ensureContract = (id: string, label: string, flagName: string, envName: string): string => {
    if (!id || !StrKey.isValidContract(id)) {
      throw new SdkError(`Missing or invalid ${label} contract ID: pass --${flagName} <C...> or set ${envName}`);
    }
    return id;
  };

  return {
    identityOracleId: command === "did:create" || command === "vc:issue"
      ? ensureContract(identityId, "identity-oracle", "identity-oracle", "IDENTITY_ORACLE_ID")
      : (StrKey.isValidContract(identityId) ? identityId : PLACEHOLDER_CONTRACT),
    creditOracleId: command === "score:read"
      ? ensureContract(creditId, "credit-oracle", "credit-oracle", "CREDIT_ORACLE_ID")
      : (StrKey.isValidContract(creditId) ? creditId : PLACEHOLDER_CONTRACT),
    revocationRegistryId: command === "vc:revoke"
      ? ensureContract(revocationId, "revocation-registry", "revocation-registry", "REVOCATION_REGISTRY_ID")
      : (StrKey.isValidContract(revocationId) ? revocationId : PLACEHOLDER_CONTRACT),
    networkPassphrase: stringFlag(flags, "network-passphrase") ?? io.env.STELLAR_NETWORK_PASSPHRASE ?? TESTNET_PASSPHRASE,
    rpcUrl: stringFlag(flags, "rpc-url") ?? io.env.STELLAR_RPC_URL ?? TESTNET_RPC_URL,
    simAccount: stringFlag(flags, "sim-account") ?? io.env.STELLAR_SIM_ACCOUNT ?? DEFAULT_SIM_ACCOUNT,
  };
}

function networkTag(passphrase: string): "testnet" | "mainnet" {
  return /public global stellar network/i.test(passphrase) ? "mainnet" : "testnet";
}

function validatePublicAddress(address: string | undefined, label: string): string {
  const trimmed = (address ?? "").trim();
  if (!trimmed || !StrKey.isValidEd25519PublicKey(trimmed)) {
    throw new SdkError(`Invalid ${label}: expected a 56-character Stellar G... public key`);
  }
  return trimmed;
}

export async function runCli(
  argv: string[],
  io: CliIo = {
    stdout: (s) => process.stdout.write(s),
    stderr: (s) => process.stderr.write(s),
    env: process.env,
    cwd: process.cwd(),
  },
  deps: CliDeps = {},
): Promise<number> {
  let activeSeed: string | undefined;
  let jsonMode = argv.includes("--json");
  const emitOut = (line: string) => io.stdout(redactSecrets(line, activeSeed) + "\n");
  const emitErr = (line: string) => io.stderr(redactSecrets(line, activeSeed) + "\n");

  try {
    const parsed = parseArgs(argv);
    jsonMode = Boolean(parsed.flags.json);
    activeSeed = stringFlag(parsed.flags, "key") ?? io.env.STELLAR_SECRET_KEY ?? io.env.EDUCHAIN_SECRET_KEY;

    if (parsed.flags.help || !parsed.command) {
      emitOut(HELP_TEXT);
      return parsed.flags.help ? 0 : 1;
    }

    if (!["did:create", "vc:issue", "vc:revoke", "score:read"].includes(parsed.command)) {
      throw new SdkError(`Unknown command "${parsed.command}". Run with --help for usage.`);
    }

    const config = resolveProtocolConfig(parsed.command, parsed.flags, io, deps);
    const sdk = new EduchainAcademySDK(config, deps.serverFactory);
    const net = networkTag(config.networkPassphrase);

    if (parsed.command === "did:create") {
      const cid = (stringFlag(parsed.flags, "cid") ?? parsed.positionals[0] ?? "").trim();
      if (!cid) throw new SdkError("did:create requires --cid <ipfs-cid>");
      const { keypair } = resolveSigner(parsed.flags, io.env);
      const subject = keypair.publicKey();
      const txHash = await sdk.anchorDID(keypair, cid);
      const did = `did:stellar:${net}:${subject}`;
      if (jsonMode) emitOut(JSON.stringify({ command: "did:create", network: net, subject, did, cid, txHash }));
      else emitOut(`DID anchored (${net})\n  DID:     ${did}\n  CID:     ${cid}\n  Tx Hash: ${txHash}`);
      return 0;
    }

    if (parsed.command === "vc:issue") {
      const subject = validatePublicAddress(stringFlag(parsed.flags, "subject") ?? parsed.positionals[0], "--subject");
      const vcBytes = resolveVcHash(stringFlag(parsed.flags, "hash"), stringFlag(parsed.flags, "vc"));
      const { keypair } = resolveSigner(parsed.flags, io.env);
      const txHash = await sdk.issueVC(keypair, subject, vcBytes);
      const vcHash = bytesToHex(vcBytes);
      if (jsonMode) emitOut(JSON.stringify({ command: "vc:issue", network: net, issuer: keypair.publicKey(), subject, vcHash, txHash }));
      else emitOut(`Credential issued (${net})\n  Issuer:  ${keypair.publicKey()}\n  Subject: ${subject}\n  VC Hash: ${vcHash}\n  Tx Hash: ${txHash}`);
      return 0;
    }

    if (parsed.command === "vc:revoke") {
      const vcBytes = resolveVcHash(stringFlag(parsed.flags, "hash") ?? parsed.positionals[0], stringFlag(parsed.flags, "vc"));
      const { keypair } = resolveSigner(parsed.flags, io.env);
      const txHash = await sdk.revokeVC(keypair, vcBytes);
      const vcHash = bytesToHex(vcBytes);
      if (jsonMode) emitOut(JSON.stringify({ command: "vc:revoke", network: net, issuer: keypair.publicKey(), vcHash, txHash }));
      else emitOut(`Credential revoked (${net})\n  Issuer:  ${keypair.publicKey()}\n  VC Hash: ${vcHash}\n  Tx Hash: ${txHash}`);
      return 0;
    }

    const subject = validatePublicAddress(stringFlag(parsed.flags, "subject") ?? parsed.positionals[0], "--subject");
    const record = await sdk.getScore(subject);
    const payload = {
      command: "score:read",
      network: net,
      subject,
      score: record.score,
      lastUpdated: record.lastUpdated,
      vcCount: record.vcCount,
      repaymentRate: record.repaymentRate,
      txVolume30d: record.txVolume30d.toString(),
    };
    if (jsonMode) emitOut(JSON.stringify(payload));
    else emitOut(`Skill Score (${net})\n  Subject:        ${subject}\n  Score:          ${record.score}\n  VC Count:       ${record.vcCount}\n  Repayment Rate: ${record.repaymentRate} bps\n  30d Tx Volume:  ${record.txVolume30d.toString()}\n  Last Updated:   ${record.lastUpdated}`);
    return 0;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (jsonMode) emitErr(JSON.stringify({ error: redactSecrets(message, activeSeed) }));
    else emitErr(`Error: ${message}`);
    return 1;
  }
}

if (typeof module !== "undefined" && !module.parent) {
  runCli(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}
