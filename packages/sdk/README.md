# @educhain-academy/sdk

TypeScript SDK for the Educhain Academy Protocol.

## Installation

```bash
npm install @educhain-academy/sdk
```

## Usage

```typescript
import { EduchainAcademySDK } from "@educhain-academy/sdk";

const sdk = new EduchainAcademySDK({
  identityOracleId: "C...",
  creditOracleId: "C...",
  revocationRegistryId: "C...",
  networkPassphrase: "Test SDF Network ; September 2015",
  rpcUrl: "https://soroban-testnet.stellar.org",
});

const score = await sdk.getScore("G...");
console.log(score.score); // e.g. 612
```

## API

### `getScore(subjectAddress: string): Promise<ScoreRecord>`

Fetches the on-chain skill score for a subject address. Uses a read-only simulation — no signing or fees required.

```typescript
interface ScoreRecord {
  score: number; // 300–850
  lastUpdated: number; // ledger timestamp
  vcCount: number; // number of verified credentials
  repaymentRate: number; // basis points (0–10000)
  txVolume30d: bigint; // 30-day transaction volume in stroops
}
```

### `verifyVC(subjectAddress: string, vcHash: Uint8Array): Promise<boolean>`

Checks whether a specific 32-byte credential hash is valid for a subject. Uses a read-only simulation against the identity-oracle contract.

```typescript
const isValid = await sdk.verifyVC("G...", vcHash);
```

`Buffer` is a subclass of `Uint8Array`, so passing a `Buffer` also works.

### `issueVC(issuerKeypair, subjectAddress, vcHash): Promise<string>`

Anchors a 32-byte credential hash for a subject on the identity-oracle contract
and returns the transaction hash. The issuer keypair must be a registered issuer.

```typescript
const txHash = await sdk.issueVC(issuerKeypair, "G...", vcHash);
```

### `revokeVC(issuerKeypair, vcHash): Promise<string>`

Revokes a previously issued credential via the revocation-registry contract and
returns the transaction hash.

```typescript
const txHash = await sdk.revokeVC(issuerKeypair, vcHash);
```

Both methods throw `ValidationError` (`instanceof SdkError`) if `vcHash` is not a 32-byte `Uint8Array`.

### Additional DID, VC, Revocation & Credit-Oracle Methods

```typescript
// Anchor a learner DID document CID ("ipfs://...", "bafy...", or "Qm...")
await sdk.anchorDID(learnerKeypair, "ipfs://QmLearnerDidDocCid");

// Issuer management (admin only) & credential history queries
await sdk.registerIssuer(adminKeypair, issuerAddress);
const activeCount = await sdk.getActiveVCCount(learnerAddress);
const totalCount = await sdk.getVCCount(learnerAddress);
const page = await sdk.getVCHistory(learnerAddress, 0, 20);

// Revocation across identity-oracle and revocation-registry
await sdk.markVCRevoked(issuerKeypair, learnerAddress, vcHash);
await sdk.batchRevokeVCs(issuerKeypair, [vcHash1, vcHash2]);
const revoked = await sdk.isRevoked(vcHash1);

// Credit-oracle score computation & active governance weights
await sdk.computeScore(callerKeypair, learnerAddress);
const weights = await sdk.getScoringWeights();
```

## SDK status

| Method                                     | Contract              | Status         |
| ------------------------------------------ | --------------------- | -------------- |
| `anchorDID(subjectKeypair, didDocCid)`     | `identity-oracle`     | ✅ Implemented |
| `registerIssuer(adminKeypair, issuer)`     | `identity-oracle`     | ✅ Implemented |
| `deregisterIssuer(adminKeypair, issuer)`   | `identity-oracle`     | ✅ Implemented |
| `issueVC(issuerKeypair, subject, hash)`    | `identity-oracle`     | ✅ Implemented |
| `markVCRevoked(issuerKeypair, subj, hash)` | `identity-oracle`     | ✅ Implemented |
| `verifyVC(subjectAddress, hash)`           | `identity-oracle`     | ✅ Implemented |
| `isVerified(subjectAddress)`               | `identity-oracle`     | ✅ Implemented |
| `getVCCount(subjectAddress)`               | `identity-oracle`     | ✅ Implemented |
| `getActiveVCCount(subjectAddress)`         | `identity-oracle`     | ✅ Implemented |
| `getVCHistory(subjectAddress, start, lim)` | `identity-oracle`     | ✅ Implemented |
| `revokeVC(issuerKeypair, hash)`            | `revocation-registry` | ✅ Implemented |
| `batchRevokeVCs(issuerKeypair, hashes)`    | `revocation-registry` | ✅ Implemented |
| `isRevoked(hash)`                          | `revocation-registry` | ✅ Implemented |
| `getScore(subjectAddress)`                 | `credit-oracle`       | ✅ Implemented |
| `computeScore(callerKeypair, subject)`     | `credit-oracle`       | ✅ Implemented |
| `getScoringWeights()`                      | `credit-oracle`       | ✅ Implemented |

## Error handling

`getScore()` and the other read methods throw typed errors so applications can distinguish failure modes:

```typescript
import {
  EduchainAcademySDK,
  NetworkError,
  ScoreNotComputedError,
  SdkError,
} from "@educhain-academy/sdk";

const sdk = new EduchainAcademySDK({...});

try {
  const score = await sdk.getScore("G...");
  console.log(`Score: ${score.score}`);
} catch (error) {
  if (error instanceof ScoreNotComputedError) {
    console.error("No score has been computed for this address yet");
  } else if (error instanceof NetworkError) {
    // RPC endpoint unreachable or timed out; safe to retry with backoff
    console.error(`Network issue: ${error.message}`);
  } else if (error instanceof SdkError) {
    // Contract rejection, missing entry, or malformed response
    console.error(`SDK error: ${error.message}`);
  } else {
    throw error;
  }
}
```

### Error types and handling

| Error Type | Extends | Cause | Message Pattern | Recommended Action |
|-----------|---------|-------|-----------------|-------------------|
| `NetworkError` | `SdkError` | RPC unreachable or request failed | `Network request failed: ...` | Retry with backoff; fall back to another RPC endpoint |
| `SimulationError` | `SdkError` | Contract call was simulated and rejected | `Simulation failed: ...` | Inspect contract state; validate arguments |
| `EntryNotFoundError` | `SimulationError` | RPC reports the entry is missing | `Simulation failed: on-chain entry not found: ...` | Confirm the contract is deployed and the key exists |
| `ScoreNotComputedError` | `SimulationError` | `get_score` returned `None` or reported no score | `Simulation failed: score not computed for address: ...` | Prompt the subject to complete scoring |
| `ValidationError` | `SdkError` | Invalid address, contract ID, CID, signer, hash length, or page range | `Invalid SDK input: ...` | Fix caller inputs before retrying |
| `ContractAuthError` | `SimulationError` | Unauthorized caller or unregistered issuer | `Simulation failed: authorization rejected: ...` | Register issuer or sign with authorized admin/issuer |
| `SubmissionError` | `SdkError` | `sendTransaction` returned non-`PENDING` status | `Transaction submission failed (...): ...` | Inspect `errorResult` XDR and retry if transient |
| `MalformedResponseError` | `SdkError` | Response shape, field, or type was unexpected | `Malformed RPC response: ...` | Check RPC/SDK version compatibility; log the response |
| `SdkError` | `Error` | Invalid arguments or transaction submission failure | Varies | Fix the call site; do not retry blindly |

### Common error scenarios

**Invalid subject address:**
```typescript
try {
  const score = await sdk.getScore("invalid");
} catch (error) {
  console.error("Subject address must be a valid Stellar address (56 chars, starts with G)");
}
```

**Subject not registered in identity-oracle:**
```typescript
try {
  const score = await sdk.getScore("GXXXXXX...");
  // If score is valid but all fields are 0, subject may not be registered
  if (score.score === 0 && score.vcCount === 0) {
    console.log("Subject has no verified credentials");
  }
} catch (error) {
  console.error("Failed to fetch score:", error.message);
}
```

**Network connectivity issues:**
```typescript
async function getScoreWithRetry(address: string, maxRetries = 3) {
  for (let attempt = 0; attempt < maxRetries; attempt++) {
    try {
      return await sdk.getScore(address);
    } catch (error) {
      if (attempt === maxRetries - 1) throw error;
      // Exponential backoff: 1s, 2s, 4s
      await new Promise(resolve => 
        setTimeout(resolve, Math.pow(2, attempt) * 1000)
      );
    }
  }
}
```

## Testing

The constructor accepts an optional second argument: a factory that returns a
Soroban RPC client. Tests can use it to inject a deterministic fake without
network access:

```typescript
const sdk = new EduchainAcademySDK(config, () => ({
  simulateTransaction: async () => ({
    result: { retval: someScVal },
  }),
}));
```

`pnpm --filter @educhain-academy/sdk test` compiles the SDK and runs the
`node:test` suite in `packages/sdk/test/`.

## Testnet contract addresses

See [`deployments.testnet.json`](../../deployments.testnet.json) at the repo root.
