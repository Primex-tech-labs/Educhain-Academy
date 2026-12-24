"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const {
  Keypair,
  StrKey,
  SorobanDataBuilder,
  xdr,
  nativeToScVal,
} = require("@stellar/stellar-sdk");

const {
  runCli,
  redactSecrets,
  resolveVcHash,
  bytesToHex,
  TESTNET_RPC_URL,
} = require("../dist/cli.js");

const IDENTITY_ID = StrKey.encodeContract(Buffer.alloc(32, 11));
const CREDIT_ID = StrKey.encodeContract(Buffer.alloc(32, 22));
const REVOCATION_ID = StrKey.encodeContract(Buffer.alloc(32, 33));

function makeHarness(overrides = {}) {
  const out = [];
  const err = [];
  const sent = [];
  const urls = [];

  const scoreMap = xdr.ScVal.scvMap([
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("score"), val: nativeToScVal(742, { type: "u32" }) }),
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("last_updated"), val: nativeToScVal(1700001234, { type: "u64" }) }),
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("vc_count"), val: nativeToScVal(4, { type: "u32" }) }),
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("repayment_rate"), val: nativeToScVal(9850, { type: "u32" }) }),
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("tx_volume_30d"), val: nativeToScVal(90000000n, { type: "i128" }) }),
  ]);

  const serverFactory = overrides.serverFactory || ((url) => {
    urls.push(url);
    return {
      getAccount: async (pub) => ({ accountId: () => pub, sequence: "100" }),
      simulateTransaction: async () => ({
        _parsed: true,
        id: "sim-1",
        latestLedger: 1,
        events: [],
        minResourceFee: "100",
        transactionData: new SorobanDataBuilder(),
        result: { auth: [], retval: overrides.retval || scoreMap },
      }),
      sendTransaction: async (signedTx) => {
        sent.push(signedTx);
        return { status: "PENDING", hash: `tx_${sent.length}_testnet` };
      },
    };
  });

  const deploymentsJson = JSON.stringify({
    network: "testnet",
    contracts: {
      "identity-oracle": IDENTITY_ID,
      "credit-oracle": CREDIT_ID,
      "revocation-registry": REVOCATION_ID,
    },
  });

  const io = {
    stdout: (s) => out.push(s),
    stderr: (s) => err.push(s),
    env: overrides.env || {},
    cwd: process.cwd(),
  };

  return { out, err, sent, urls, io, deps: { serverFactory, readFile: overrides.readFile || (() => deploymentsJson) } };
}

test("CLI --help prints usage and runs cleanly as a standalone Node binary", async () => {
  const h = makeHarness();
  assert.equal(await runCli(["--help"], h.io, h.deps), 0);
  assert.match(h.out.join(""), /did:create[\s\S]*vc:issue[\s\S]*vc:revoke[\s\S]*score:read/);

  const binPath = path.resolve(__dirname, "../dist/cli.js");
  const proc = spawnSync(process.execPath, [binPath, "--help"], { encoding: "utf8" });
  assert.equal(proc.status, 0);
  assert.match(proc.stdout, /--json/);
});

test("did:create, vc:issue, vc:revoke, and score:read execute against Testnet in JSON and human modes", async () => {
  const learner = Keypair.random();
  const issuer = Keypair.random();

  const h1 = makeHarness({ env: { STELLAR_SECRET_KEY: learner.secret() } });
  assert.equal(await runCli(["did:create", "--cid", "QmDidCid123", "--json"], h1.io, h1.deps), 0);
  const didRes = JSON.parse(h1.out.join(""));
  assert.equal(didRes.command, "did:create");
  assert.equal(didRes.did, `did:stellar:testnet:${learner.publicKey()}`);
  assert.equal(didRes.cid, "QmDidCid123");
  assert.equal(didRes.txHash, "tx_1_testnet");
  assert.equal(h1.urls[0], TESTNET_RPC_URL);
  assert.equal(h1.sent[0].signatures.length, 1);

  const hashHex = "ab".repeat(32);
  const h2 = makeHarness();
  assert.equal(await runCli(["vc:issue", "--subject", learner.publicKey(), "--hash", hashHex, "--key", issuer.secret(), "--json"], h2.io, h2.deps), 0);
  const issueRes = JSON.parse(h2.out.join(""));
  assert.equal(issueRes.command, "vc:issue");
  assert.equal(issueRes.issuer, issuer.publicKey());
  assert.equal(issueRes.subject, learner.publicKey());
  assert.equal(issueRes.vcHash, hashHex);

  const h3 = makeHarness({ env: { STELLAR_SECRET_KEY: issuer.secret() } });
  assert.equal(await runCli(["vc:revoke", "--vc", '{"credential":"course-101"}'], h3.io, h3.deps), 0);
  assert.match(h3.out.join(""), /Credential revoked \(testnet\)/);
  assert.match(h3.out.join(""), new RegExp(bytesToHex(resolveVcHash(undefined, '{"credential":"course-101"}'))));

  const h4 = makeHarness();
  assert.equal(await runCli(["score:read", "--subject", learner.publicKey(), "--json"], h4.io, h4.deps), 0);
  const scoreRes = JSON.parse(h4.out.join(""));
  assert.deepEqual(scoreRes, {
    command: "score:read",
    network: "testnet",
    subject: learner.publicKey(),
    score: 742,
    lastUpdated: 1700001234,
    vcCount: 4,
    repaymentRate: 9850,
    txVolume30d: "90000000",
  });
});

test("never prints or leaks secrets even when RPC errors echo the signer seed", async () => {
  const kp = Keypair.random();
  const seed = kp.secret();
  const h = makeHarness({
    serverFactory: () => ({
      getAccount: async () => {
        throw new Error(`RPC debug leaked seed ${seed} in transport failure`);
      },
    }),
  });
  const code = await runCli(["did:create", "--cid", "QmTest", "--key", seed, "--json"], h.io, h.deps);
  assert.equal(code, 1);
  const combined = h.out.join("") + h.err.join("");
  assert.ok(!combined.includes(seed), "secret seed must never appear in stdout or stderr");
  assert.match(combined, /REDACTED/);
  assert.ok(!redactSecrets(`key=${seed}`).includes(seed));
});
