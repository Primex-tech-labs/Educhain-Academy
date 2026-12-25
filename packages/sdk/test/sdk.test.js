"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");

const {
  Keypair,
  StrKey,
  xdr,
  nativeToScVal,
} = require("@stellar/stellar-sdk");

const {
  EduchainAcademySDK,
  SdkError,
  NetworkError,
  SimulationError,
  EntryNotFoundError,
  MalformedResponseError,
  ScoreNotComputedError,
} = require("../dist/index.js");

const networkPassphrase = "Test SDF Network ; September 2015";
const rpcUrl = "http://localhost:8000";

const subjectAddress = Keypair.random().publicKey();

function makeConfig() {
  return {
    identityOracleId: StrKey.encodeContract(Buffer.alloc(32, 1)),
    creditOracleId: StrKey.encodeContract(Buffer.alloc(32, 2)),
    revocationRegistryId: StrKey.encodeContract(Buffer.alloc(32, 3)),
    networkPassphrase,
    rpcUrl,
    simAccount: Keypair.random().publicKey(),
  };
}

function sdkWithSimulation(simulate) {
  return new EduchainAcademySDK(makeConfig(), () => ({
    simulateTransaction: simulate,
  }));
}

function scMap(entries) {
  return xdr.ScVal.scvMap(
    entries.map(
      ([name, val]) =>
        new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(name), val }),
    ),
  );
}

function scoreStruct(overrides = {}) {
  const f = {
    score: 700,
    last_updated: 1700000000,
    vc_count: 3,
    repayment_rate: 9900,
    tx_volume_30d: 12345n,
    ...overrides,
  };
  return scMap([
    ["score", nativeToScVal(f.score, { type: "u32" })],
    ["last_updated", nativeToScVal(f.last_updated, { type: "u64" })],
    ["vc_count", nativeToScVal(f.vc_count, { type: "u32" })],
    ["repayment_rate", nativeToScVal(f.repayment_rate, { type: "u32" })],
    ["tx_volume_30d", nativeToScVal(f.tx_volume_30d, { type: "i128" })],
  ]);
}

function success(retval) {
  return async () => ({ result: { retval } });
}

test("getScore parses a full on-chain ScoreRecord", async () => {
  const sdk = sdkWithSimulation(success(scoreStruct()));
  const record = await sdk.getScore(subjectAddress);

  assert.deepEqual(
    { ...record },
    {
      score: 700,
      lastUpdated: 1700000000,
      vcCount: 3,
      repaymentRate: 9900,
      txVolume30d: 12345n,
    },
  );
});

test("getScore throws ScoreNotComputedError for a simulated not-computed error", async () => {
  const sdk = sdkWithSimulation(async () => ({
    error: "HostError: score not computed for subject",
  }));

  await assert.rejects(sdk.getScore(subjectAddress), (err) => {
    assert.ok(err instanceof ScoreNotComputedError);
    assert.ok(err instanceof SimulationError);
    assert.equal(err.name, "ScoreNotComputedError");
    assert.match(err.message, new RegExp(subjectAddress));
    return true;
  });
});

test("getScore throws ScoreNotComputedError when get_score returns None", async () => {
  const sdk = sdkWithSimulation(success(xdr.ScVal.scvVoid()));

  await assert.rejects(
    sdk.getScore(subjectAddress),
    ScoreNotComputedError,
  );
});

test("getScore throws EntryNotFoundError when the entry is missing", async () => {
  const sdk = sdkWithSimulation(async () => ({
    error: "ledger entry not found for contract",
  }));

  await assert.rejects(sdk.getScore(subjectAddress), (err) => {
    assert.ok(err instanceof EntryNotFoundError);
    assert.ok(err instanceof SimulationError);
    assert.equal(err.name, "EntryNotFoundError");
    return true;
  });
});

test("getScore throws SimulationError for an unclassified contract error", async () => {
  const sdk = sdkWithSimulation(async () => ({
    error: "HostError: invocation trapped",
  }));

  await assert.rejects(sdk.getScore(subjectAddress), (err) => {
    assert.ok(err instanceof SimulationError);
    assert.equal(err.name, "SimulationError");
    return true;
  });
});

test("getScore throws MalformedResponseError when retval is missing", async () => {
  const sdk = sdkWithSimulation(async () => ({ result: {} }));

  await assert.rejects(
    sdk.getScore(subjectAddress),
    MalformedResponseError,
  );
});

test("getScore throws MalformedResponseError for a non-struct retval", async () => {
  const sdk = sdkWithSimulation(
    success(nativeToScVal(42, { type: "u32" })),
  );

  await assert.rejects(
    sdk.getScore(subjectAddress),
    MalformedResponseError,
  );
});

test("getScore throws MalformedResponseError when a struct field is missing", async () => {
  const incomplete = scMap([
    ["score", nativeToScVal(700, { type: "u32" })],
  ]);
  const sdk = sdkWithSimulation(success(incomplete));

  await assert.rejects(sdk.getScore(subjectAddress), (err) => {
    assert.ok(err instanceof MalformedResponseError);
    assert.match(err.message, /last_updated/);
    return true;
  });
});

test("verifyVC returns true for a valid credential hash", async () => {
  const sdk = sdkWithSimulation(success(nativeToScVal(true)));

  assert.equal(
    await sdk.verifyVC(subjectAddress, Buffer.alloc(32, 1)),
    true,
  );
});

test("verifyVC returns false for a revoked credential hash", async () => {
  const sdk = sdkWithSimulation(success(nativeToScVal(false)));

  assert.equal(
    await sdk.verifyVC(subjectAddress, Buffer.alloc(32, 2)),
    false,
  );
});

test("verifyVC rejects hashes that are not exactly 32 bytes", async () => {
  const sdk = sdkWithSimulation(success(nativeToScVal(true)));

  await assert.rejects(
    sdk.verifyVC(subjectAddress, Buffer.alloc(31)),
    (err) => {
      assert.ok(err instanceof SdkError);
      assert.match(err.message, /exactly 32 bytes/);
      return true;
    },
  );
});

test("verifyVC throws MalformedResponseError for a non-boolean result", async () => {
  const sdk = sdkWithSimulation(
    success(nativeToScVal(5, { type: "u32" })),
  );

  await assert.rejects(
    sdk.verifyVC(subjectAddress, Buffer.alloc(32, 1)),
    MalformedResponseError,
  );
});

test("isVerified returns a boolean result", async () => {
  const sdk = sdkWithSimulation(success(nativeToScVal(true)));

  assert.equal(await sdk.isVerified(subjectAddress), true);
});

test("isVerified throws MalformedResponseError for a non-boolean result", async () => {
  const sdk = sdkWithSimulation(
    success(nativeToScVal("yes", { type: "string" })),
  );

  await assert.rejects(sdk.isVerified(subjectAddress), MalformedResponseError);
});

test("transport failures surface as NetworkError", async () => {
  const sdk = sdkWithSimulation(async () => {
    throw new Error("connection refused");
  });

  await assert.rejects(
    sdk.getScore(subjectAddress),
    (err) => {
      assert.ok(err instanceof NetworkError);
      assert.ok(err instanceof SdkError);
      assert.equal(err.name, "NetworkError");
      assert.match(err.message, /connection refused/);
      return true;
    },
  );
});

test("a malformed simulation response is rejected", async () => {
  const sdk = sdkWithSimulation(async () => null);

  await assert.rejects(
    sdk.getScore(subjectAddress),
    MalformedResponseError,
  );
});

test("issueVC rejects hashes that are not exactly 32 bytes", async () => {
  const sdk = sdkWithSimulation(async () => {
    throw new Error("RPC must not be called for invalid input");
  });
  const issuer = { publicKey: () => subjectAddress, sign: () => {} };

  await assert.rejects(
    sdk.issueVC(issuer, subjectAddress, Buffer.alloc(31)),
    (err) => {
      assert.ok(err instanceof SdkError);
      assert.match(err.message, /exactly 32 bytes/);
      return true;
    },
  );
});

test("revokeVC rejects hashes that are not exactly 32 bytes", async () => {
  const sdk = sdkWithSimulation(async () => {
    throw new Error("RPC must not be called for invalid input");
  });
  const issuer = { publicKey: () => subjectAddress, sign: () => {} };

  await assert.rejects(
    sdk.revokeVC(issuer, Buffer.alloc(33)),
    (err) => {
      assert.ok(err instanceof SdkError);
      assert.match(err.message, /exactly 32 bytes/);
      return true;
    },
  );
});


test("config allows omitting simAccount and rejects malformed contract IDs", () => {
  const {
    ValidationError,
    DEFAULT_SIM_ACCOUNT,
  } = require("../dist/index.js");
  const cfg = makeConfig();
  delete cfg.simAccount;
  assert.ok(DEFAULT_SIM_ACCOUNT.startsWith("G"));
  assert.doesNotThrow(() => new EduchainAcademySDK(cfg, () => ({})));

  assert.throws(
    () =>
      new EduchainAcademySDK(
        { ...makeConfig(), identityOracleId: "not-a-contract" },
        () => ({}),
      ),
    ValidationError,
  );
});

test("anchorDID, issueVC, registerIssuer, deregisterIssuer, markVCRevoked, revokeVC, batchRevokeVCs, and computeScore submit signed transactions", async () => {
  const { SubmissionError, ValidationError } = require("../dist/index.js");
  const signer = Keypair.random();
  const target = Keypair.random().publicKey();
  const calls = [];

  const sdk = new EduchainAcademySDK(makeConfig(), () => ({
    getAccount: async () => ({ sequence: "100" }),
    simulateTransaction: async (tx) => {
      calls.push(tx);
      return { result: { retval: xdr.ScVal.scvVoid() } };
    },
    sendTransaction: async () => ({ status: "PENDING", hash: "tx_ok_hash" }),
  }));

  assert.equal(await sdk.anchorDID(signer, "ipfs://QmValidDidDocCid123"), "tx_ok_hash");
  assert.equal(await sdk.registerIssuer(signer, target), "tx_ok_hash");
  assert.equal(await sdk.deregisterIssuer(signer, target), "tx_ok_hash");
  assert.equal(await sdk.issueVC(signer, target, Buffer.alloc(32, 7)), "tx_ok_hash");
  assert.equal(await sdk.markVCRevoked(signer, target, Buffer.alloc(32, 7)), "tx_ok_hash");
  assert.equal(await sdk.revokeVC(signer, Buffer.alloc(32, 7)), "tx_ok_hash");
  assert.equal(
    await sdk.batchRevokeVCs(signer, [Buffer.alloc(32, 1), Buffer.alloc(32, 2)]),
    "tx_ok_hash",
  );
  assert.equal(await sdk.computeScore(signer, target), "tx_ok_hash");
  assert.equal(calls.length, 8);

  // Invalid DID CID prefix/length rejected with ValidationError before RPC
  await assert.rejects(sdk.anchorDID(signer, "http://bad"), ValidationError);
  await assert.rejects(sdk.anchorDID(signer, "Qm12"), ValidationError);
  await assert.rejects(sdk.batchRevokeVCs(signer, []), ValidationError);

  // Non-PENDING sendTransaction raises SubmissionError
  const failingSdk = new EduchainAcademySDK(makeConfig(), () => ({
    getAccount: async () => ({ sequence: "100" }),
    simulateTransaction: async () => ({ result: { retval: xdr.ScVal.scvVoid() } }),
    sendTransaction: async () => ({ status: "ERROR", errorResult: "tx_bad_auth" }),
  }));
  await assert.rejects(
    failingSdk.revokeVC(signer, Buffer.alloc(32, 9)),
    SubmissionError,
  );
});


test("isRevoked, getVCCount, getActiveVCCount, getVCHistory, getScoringWeights, and ContractAuthError", async () => {
  const {
    Address,
  } = require("@stellar/stellar-sdk");
  const {
    ContractAuthError,
    ValidationError,
  } = require("../dist/index.js");

  assert.equal(
    await sdkWithSimulation(success(nativeToScVal(true))).isRevoked(Buffer.alloc(32, 3)),
    true,
  );
  assert.equal(
    await sdkWithSimulation(success(nativeToScVal(5, { type: "u32" }))).getVCCount(subjectAddress),
    5,
  );
  assert.equal(
    await sdkWithSimulation(success(nativeToScVal(4, { type: "u32" }))).getActiveVCCount(subjectAddress),
    4,
  );

  const issuerAddr = Keypair.random().publicKey();
  const vcStruct = scMap([
    ["vc_hash", nativeToScVal(Buffer.alloc(32, 0xab), { type: "bytes" })],
    ["issuer", new Address(issuerAddr).toScVal()],
    ["anchored_at", nativeToScVal(1700001234, { type: "u64" })],
    ["revoked", nativeToScVal(false)],
  ]);
  const history = await sdkWithSimulation(
    success(xdr.ScVal.scvVec([vcStruct])),
  ).getVCHistory(subjectAddress, 0, 10);
  assert.equal(history.length, 1);
  assert.equal(history[0].issuer, issuerAddr);
  assert.equal(history[0].anchoredAt, 1700001234);
  assert.equal(history[0].revoked, false);
  assert.equal(history[0].vcHash.length, 32);

  const weightsStruct = scMap([
    ["vc_weight", nativeToScVal(40, { type: "u32" })],
    ["tx_weight", nativeToScVal(30, { type: "u32" })],
    ["repayment_weight", nativeToScVal(30, { type: "u32" })],
  ]);
  const weights = await sdkWithSimulation(success(weightsStruct)).getScoringWeights();
  assert.deepEqual(weights, { vcWeight: 40, txWeight: 30, repaymentWeight: 30 });

  await assert.rejects(
    sdkWithSimulation(success(nativeToScVal(0, { type: "u32" }))).getVCHistory(subjectAddress, 0, 101),
    ValidationError,
  );
  await assert.rejects(
    sdkWithSimulation(success(nativeToScVal(true))).isVerified("INVALID_ADDR"),
    ValidationError,
  );
  await assert.rejects(
    sdkWithSimulation(async () => ({ error: "HostError: Error(Contract, #3) issuer not registered" })).getVCCount(subjectAddress),
    ContractAuthError,
  );
});
