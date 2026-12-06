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
