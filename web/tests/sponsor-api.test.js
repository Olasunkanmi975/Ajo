import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  Account,
  Address,
  Keypair,
  Networks,
  nativeToScVal,
  rpc,
  xdr,
} from '@stellar/stellar-sdk';
import {
  DEFAULT_SMART_ACCOUNT_WASM_HASH,
  DEFAULT_TOKEN_CONTRACT_ID,
  DEFAULT_WEBAUTHN_VERIFIER_ADDRESS,
  SlidingWindowLimiter,
  fundSmartAccountWithXlm,
  getClientIp,
  getServerConfig,
  submitSponsoredHostFunction,
  validateAjoSponsorPayload,
  validateSmartAccountDeployPayload,
  verifySmartAccountWasmHash,
} from '../api/_lib/sponsor-core.js';
import { createSponsorHandler } from '../api/sponsor.js';
import { createDeployAccountHandler } from '../api/deploy-account.js';
import { createFundAccountHandler } from '../api/fund-account.js';

const AJO_CONTRACT_ID = 'CAABVOD7VLKKO6JQPUEZ5TFNU5W6V3WD2NF6WPFLBHUHY3LMDTFIEYBR';
const SMART_ACCOUNT_1 = 'CDUGPQHTRKN5TR23JU5NY6AVL3L5MZFU6PEREPPAUNAIKOAJIDYBXSD2';
const SMART_ACCOUNT_2 = 'CB6WQFT6M7FIPVY6CGAFJMOXQREPKJWSZB3IECXXJVZTIB5X7SFIK7AG';
const OTHER_CONTRACT = DEFAULT_TOKEN_CONTRACT_ID;
const TEST_DEPLOYER_G = Keypair.random().publicKey();
const TEST_SPONSOR_SECRET = Keypair.random().secret();
const TEST_FAUCET_SECRET = Keypair.random().secret();

function makeInvokeFunc(contractId, fnName, args) {
  return xdr.HostFunction.hostFunctionTypeInvokeContract(
    new xdr.InvokeContractArgs({
      contractAddress: Address.fromString(contractId).toScAddress(),
      functionName: fnName,
      args,
    })
  ).toXdr('base64');
}

function makeContractAuthEntry({
  signerAddress,
  contractId,
  fnName,
  credentialType = 'v2',
}) {
  const addrCreds = new xdr.SorobanAddressCredentials({
    address: Address.fromString(signerAddress).toScAddress(),
    nonce: xdr.Int64.fromString('42'),
    signatureExpirationLedger: 123456,
    signature: xdr.ScVal.scvVoid(),
  });

  let credentials;
  if (credentialType === 'v1') {
    credentials = xdr.SorobanCredentials.sorobanCredentialsAddress(addrCreds);
  } else if (credentialType === 'v2') {
    credentials = xdr.SorobanCredentials.sorobanCredentialsAddressV2(addrCreds);
  } else if (credentialType === 'source') {
    credentials = xdr.SorobanCredentials.sorobanCredentialsSourceAccount();
  } else {
    throw new Error(`Unknown credentialType ${credentialType}`);
  }

  return new xdr.SorobanAuthorizationEntry({
    credentials,
    rootInvocation: new xdr.SorobanAuthorizedInvocation({
      function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
        new xdr.InvokeContractArgs({
          contractAddress: Address.fromString(contractId).toScAddress(),
          functionName: fnName,
          args: [],
        })
      ),
      subInvocations: [],
    }),
  }).toXdr('base64');
}

function makeMemberCallPayload(fnName, {
  contractId = AJO_CONTRACT_ID,
  circleId = 1n,
  member = SMART_ACCOUNT_1,
  signerAddress = member,
  authContractId = contractId,
  authFnName = fnName,
  credentialType = 'v2',
} = {}) {
  return {
    func: makeInvokeFunc(contractId, fnName, [
      nativeToScVal(circleId, { type: 'u64' }),
      Address.fromString(member).toScVal(),
    ]),
    auth: [
      makeContractAuthEntry({
        signerAddress,
        contractId: authContractId,
        fnName: authFnName,
        credentialType,
      }),
    ],
  };
}

function makeCreateCirclePayload({
  contractId = AJO_CONTRACT_ID,
  creator = SMART_ACCOUNT_1,
  token = DEFAULT_TOKEN_CONTRACT_ID,
  credentialType = 'v2',
} = {}) {
  return {
    func: makeInvokeFunc(contractId, 'create_circle', [
      Address.fromString(creator).toScVal(),
      Address.fromString(token).toScVal(),
      nativeToScVal(2, { type: 'u32' }),
      nativeToScVal(100_000_000n, { type: 'i128' }),
      nativeToScVal(100_000_000n, { type: 'i128' }),
      nativeToScVal(60n, { type: 'u64' }),
      nativeToScVal(30n, { type: 'u64' }),
    ]),
    auth: [
      makeContractAuthEntry({
        signerAddress: creator,
        contractId,
        fnName: 'create_circle',
        credentialType,
      }),
    ],
  };
}

function makeSettleRoundPayload({
  contractId = AJO_CONTRACT_ID,
  circleId = 1n,
  auth = [],
} = {}) {
  return {
    func: makeInvokeFunc(contractId, 'settle_round', [
      nativeToScVal(circleId, { type: 'u64' }),
    ]),
    auth,
  };
}

function makeCreateContractV2Payload({
  wasmHashHex = DEFAULT_SMART_ACCOUNT_WASM_HASH,
  verifierAddress = DEFAULT_WEBAUTHN_VERIFIER_ADDRESS,
  credentialType = 'v1',
  withSubInvocation = false,
  constructorArgsOverride = null,
} = {}) {
  const signerVec = xdr.ScVal.scvVec([
    xdr.ScVal.scvVec([
      xdr.ScVal.scvSymbol('External'),
      Address.fromString(verifierAddress).toScVal(),
      xdr.ScVal.scvBytes(Buffer.alloc(65, 4)),
    ]),
  ]);

  const constructorArgs = constructorArgsOverride ?? [signerVec, xdr.ScVal.scvMap([])];

  const createV2 = new xdr.CreateContractArgsV2({
    contractIdPreimage: xdr.ContractIdPreimage.contractIdPreimageFromAddress(
      new xdr.ContractIdPreimageFromAddress({
        address: Address.fromString(TEST_DEPLOYER_G).toScAddress(),
        salt: Buffer.alloc(32, 7),
      })
    ),
    executable: xdr.ContractExecutable.contractExecutableWasm(Buffer.from(wasmHashHex, 'hex')),
    constructorArgs,
  });

  const func = xdr.HostFunction.hostFunctionTypeCreateContractV2(createV2);

  const addrCreds = new xdr.SorobanAddressCredentials({
    address: Address.fromString(TEST_DEPLOYER_G).toScAddress(),
    nonce: xdr.Int64.fromString('9'),
    signatureExpirationLedger: 123456,
    signature: xdr.ScVal.scvVoid(),
  });

  const credentials =
    credentialType === 'source'
      ? xdr.SorobanCredentials.sorobanCredentialsSourceAccount()
      : xdr.SorobanCredentials.sorobanCredentialsAddress(addrCreds);

  const subInvocations = withSubInvocation
    ? [
        new xdr.SorobanAuthorizedInvocation({
          function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
            new xdr.InvokeContractArgs({
              contractAddress: Address.fromString(OTHER_CONTRACT).toScAddress(),
              functionName: 'transfer',
              args: [],
            })
          ),
          subInvocations: [],
        }),
      ]
    : [];

  const authEntry = new xdr.SorobanAuthorizationEntry({
    credentials,
    rootInvocation: new xdr.SorobanAuthorizedInvocation({
      function:
        xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeCreateContractV2HostFn(
          createV2
        ),
      subInvocations,
    }),
  });

  return {
    func: func.toXdr('base64'),
    auth: [authEntry.toXdr('base64')],
  };
}

function makeMockReq(body, { method = 'POST', ip = '10.0.0.1', headers = null } = {}) {
  return {
    method,
    body,
    headers: headers ?? { 'x-vercel-forwarded-for': ip },
    socket: { remoteAddress: ip },
  };
}

function makeMockRes() {
  const headers = {};
  let bodyText = '';
  return {
    statusCode: 200,
    headers,
    setHeader(name, value) {
      headers[name.toLowerCase()] = value;
    },
    end(chunk = '') {
      bodyText += chunk;
    },
    json() {
      return bodyText ? JSON.parse(bodyText) : {};
    },
  };
}

function makeMockSimResponse(retval = xdr.ScVal.scvVoid()) {
  const txData = new xdr.SorobanTransactionData({
    ext: xdr.SorobanTransactionDataExt.v0(),
    resources: new xdr.SorobanResources({
      footprint: new xdr.LedgerFootprint({ readOnly: [], readWrite: [] }),
      instructions: 1000,
      diskReadBytes: 0,
      writeBytes: 0,
    }),
    resourceFee: xdr.Int64.fromString('100000'),
  });

  return {
    id: 'sim-1',
    latestLedger: 1000,
    events: [],
    minResourceFee: '100000',
    transactionData: {
      build: () => txData,
    },
    result: {
      auth: [],
      retval,
    },
    _parsed: true,
  };
}

describe('getServerConfig & getClientIp', () => {
  it('never falls back faucetSecret to sponsorSecret', () => {
    const cfg = getServerConfig({
      SPONSOR_SECRET_KEY: TEST_SPONSOR_SECRET,
      AJO_CONTRACT_ID,
    });
    assert.equal(cfg.sponsorSecret, TEST_SPONSOR_SECRET);
    assert.equal(cfg.faucetSecret, '');
  });

  it('prefers x-vercel-forwarded-for and falls back to x-forwarded-for, x-real-ip, and socket', () => {
    assert.equal(
      getClientIp({
        headers: {
          'x-vercel-forwarded-for': '203.0.113.9, 10.0.0.1',
          'x-forwarded-for': '198.51.100.2',
          'x-real-ip': '192.0.2.3',
        },
        socket: { remoteAddress: '127.0.0.1' },
      }),
      '203.0.113.9'
    );

    assert.equal(
      getClientIp({
        headers: {
          'x-forwarded-for': '198.51.100.2, 10.0.0.1',
          'x-real-ip': '192.0.2.3',
        },
        socket: { remoteAddress: '127.0.0.1' },
      }),
      '198.51.100.2'
    );

    assert.equal(
      getClientIp({
        headers: { 'x-real-ip': '192.0.2.3' },
        socket: { remoteAddress: '127.0.0.1' },
      }),
      '192.0.2.3'
    );

    assert.equal(
      getClientIp({ headers: {}, socket: { remoteAddress: '127.0.0.1' } }),
      '127.0.0.1'
    );
  });
});

describe('validateAjoSponsorPayload (allowlist)', () => {
  for (const fnName of ['join', 'leave', 'contribute', 'claim_payout', 'withdraw_stake']) {
    it(`allows ${fnName} with AddressV2 credentials on the Ajo contract`, () => {
      const payload = makeMemberCallPayload(fnName);
      const res = validateAjoSponsorPayload(payload, AJO_CONTRACT_ID, DEFAULT_TOKEN_CONTRACT_ID);
      assert.equal(res.ok, true);
      assert.equal(res.fnName, fnName);
      assert.equal(res.memberAddress, SMART_ACCOUNT_1);
    });
  }

  it('allows create_circle when token matches the configured native token contract ID', () => {
    const payload = makeCreateCirclePayload({ token: DEFAULT_TOKEN_CONTRACT_ID });
    const res = validateAjoSponsorPayload(payload, AJO_CONTRACT_ID, DEFAULT_TOKEN_CONTRACT_ID);
    assert.equal(res.ok, true);
    assert.equal(res.fnName, 'create_circle');
    assert.equal(res.memberAddress, SMART_ACCOUNT_1);
  });

  it('refuses create_circle when token does not match the configured native token contract ID (403)', () => {
    const payload = makeCreateCirclePayload({ token: AJO_CONTRACT_ID });
    const res = validateAjoSponsorPayload(payload, AJO_CONTRACT_ID, DEFAULT_TOKEN_CONTRACT_ID);
    assert.equal(res.ok, false);
    assert.equal(res.status, 403);
    assert.match(res.error, /token/i);
  });

  it('allows permissionless settle_round with empty auth array', () => {
    const payload = makeSettleRoundPayload();
    const res = validateAjoSponsorPayload(payload, AJO_CONTRACT_ID, DEFAULT_TOKEN_CONTRACT_ID);
    assert.equal(res.ok, true);
    assert.equal(res.fnName, 'settle_round');
    assert.equal(res.memberAddress, null);
    assert.equal(res.decodedAuth.length, 0);
  });

  it('refuses non-Ajo contract calls (403)', () => {
    const payload = makeMemberCallPayload('join', { contractId: OTHER_CONTRACT });
    const res = validateAjoSponsorPayload(payload, AJO_CONTRACT_ID, DEFAULT_TOKEN_CONTRACT_ID);
    assert.equal(res.ok, false);
    assert.equal(res.status, 403);
  });

  it('refuses disallowed Ajo functions such as extend_ttl and get_circle (403)', () => {
    for (const badFn of ['extend_ttl', 'get_circle', 'circle_count', 'arbitrary_fn']) {
      const payload = {
        func: makeInvokeFunc(AJO_CONTRACT_ID, badFn, [nativeToScVal(1n, { type: 'u64' })]),
        auth: [],
      };
      const res = validateAjoSponsorPayload(payload, AJO_CONTRACT_ID, DEFAULT_TOKEN_CONTRACT_ID);
      assert.equal(res.ok, false);
      assert.equal(res.status, 403);
    }
  });

  it('refuses CreateContractV2 payloads sent to /api/sponsor (403)', () => {
    const payload = makeCreateContractV2Payload();
    const res = validateAjoSponsorPayload(payload, AJO_CONTRACT_ID, DEFAULT_TOKEN_CONTRACT_ID);
    assert.equal(res.ok, false);
    assert.equal(res.status, 403);
  });

  it('refuses SourceAccount credentials on allowed calls (403)', () => {
    const payload = makeMemberCallPayload('join', { credentialType: 'source' });
    const res = validateAjoSponsorPayload(payload, AJO_CONTRACT_ID, DEFAULT_TOKEN_CONTRACT_ID);
    assert.equal(res.ok, false);
    assert.equal(res.status, 403);
  });

  it('refuses auth entry whose signer does not match the member argument (403)', () => {
    const payload = makeMemberCallPayload('contribute', {
      member: SMART_ACCOUNT_1,
      signerAddress: SMART_ACCOUNT_2,
    });
    const res = validateAjoSponsorPayload(payload, AJO_CONTRACT_ID, DEFAULT_TOKEN_CONTRACT_ID);
    assert.equal(res.ok, false);
    assert.equal(res.status, 403);
  });

  it('refuses auth entry targeting a different contract or function (403)', () => {
    const payload = makeMemberCallPayload('join', {
      authContractId: OTHER_CONTRACT,
      authFnName: 'transfer',
    });
    const res = validateAjoSponsorPayload(payload, AJO_CONTRACT_ID, DEFAULT_TOKEN_CONTRACT_ID);
    assert.equal(res.ok, false);
    assert.equal(res.status, 403);
  });

  it('refuses non-empty auth entries smuggled on permissionless settle_round (403)', () => {
    const payload = makeSettleRoundPayload({
      auth: [
        makeContractAuthEntry({
          signerAddress: SMART_ACCOUNT_1,
          contractId: AJO_CONTRACT_ID,
          fnName: 'settle_round',
        }),
      ],
    });
    const res = validateAjoSponsorPayload(payload, AJO_CONTRACT_ID, DEFAULT_TOKEN_CONTRACT_ID);
    assert.equal(res.ok, false);
    assert.equal(res.status, 403);
  });
});

describe('validateSmartAccountDeployPayload (/api/deploy-account)', () => {
  const opts = {
    allowedWasmHash: DEFAULT_SMART_ACCOUNT_WASM_HASH,
    allowedWebauthnVerifier: DEFAULT_WEBAUTHN_VERIFIER_ADDRESS,
  };

  it('allows pinned OpenZeppelin smart-account WASM + pinned WebAuthn verifier + empty policies map', () => {
    const res = validateSmartAccountDeployPayload(makeCreateContractV2Payload(), opts);
    assert.equal(res.ok, true);
  });

  it('refuses non-empty constructor policies map in arg[1] (403)', () => {
    const signerVec = xdr.ScVal.scvVec([
      xdr.ScVal.scvVec([
        xdr.ScVal.scvSymbol('External'),
        Address.fromString(DEFAULT_WEBAUTHN_VERIFIER_ADDRESS).toScVal(),
        xdr.ScVal.scvBytes(Buffer.alloc(65, 4)),
      ]),
    ]);
    const nonEmptyPolicies = xdr.ScVal.scvMap([
      new xdr.ScMapEntry({
        key: Address.fromString(AJO_CONTRACT_ID).toScVal(),
        val: xdr.ScVal.scvVoid(),
      }),
    ]);
    const res = validateSmartAccountDeployPayload(
      makeCreateContractV2Payload({ constructorArgsOverride: [signerVec, nonEmptyPolicies] }),
      opts
    );
    assert.equal(res.ok, false);
    assert.equal(res.status, 403);
    assert.match(res.error, /empty constructor policies map/i);
  });

  it('refuses wrong constructor arg count or non-map arg[1] (403)', () => {
    const signerVec = xdr.ScVal.scvVec([
      xdr.ScVal.scvVec([
        xdr.ScVal.scvSymbol('External'),
        Address.fromString(DEFAULT_WEBAUTHN_VERIFIER_ADDRESS).toScVal(),
        xdr.ScVal.scvBytes(Buffer.alloc(65, 4)),
      ]),
    ]);
    const missingSecond = validateSmartAccountDeployPayload(
      makeCreateContractV2Payload({ constructorArgsOverride: [signerVec] }),
      opts
    );
    assert.equal(missingSecond.ok, false);
    assert.equal(missingSecond.status, 403);

    const wrongSecondType = validateSmartAccountDeployPayload(
      makeCreateContractV2Payload({ constructorArgsOverride: [signerVec, xdr.ScVal.scvVoid()] }),
      opts
    );
    assert.equal(wrongSecondType.ok, false);
    assert.equal(wrongSecondType.status, 403);
  });

  it('refuses contract creation with any other WASM hash (403)', () => {
    const res = validateSmartAccountDeployPayload(
      makeCreateContractV2Payload({ wasmHashHex: 'a'.repeat(64) }),
      opts
    );
    assert.equal(res.ok, false);
    assert.equal(res.status, 403);
  });

  it('refuses contract creation with an unpinned verifier address (403)', () => {
    const res = validateSmartAccountDeployPayload(
      makeCreateContractV2Payload({ verifierAddress: AJO_CONTRACT_ID }),
      opts
    );
    assert.equal(res.ok, false);
    assert.equal(res.status, 403);
  });

  it('refuses SourceAccount credentials on deploy (403)', () => {
    const res = validateSmartAccountDeployPayload(
      makeCreateContractV2Payload({ credentialType: 'source' }),
      opts
    );
    assert.equal(res.ok, false);
    assert.equal(res.status, 403);
  });

  it('refuses deploy auth entries carrying sub-invocations (403)', () => {
    const res = validateSmartAccountDeployPayload(
      makeCreateContractV2Payload({ withSubInvocation: true }),
      opts
    );
    assert.equal(res.ok, false);
    assert.equal(res.status, 403);
  });

  it('refuses InvokeContract sent to /api/deploy-account (403)', async () => {
    const handler = createDeployAccountHandler({
      env: { AJO_CONTRACT_ID, SPONSOR_SECRET_KEY: TEST_SPONSOR_SECRET },
      submitSponsoredHostFunction: async () => ({ success: true, hash: '0'.repeat(64) }),
    });
    const req = makeMockReq(makeMemberCallPayload('join'));
    const res = makeMockRes();
    await handler(req, res);
    assert.equal(res.statusCode, 403);
  });
});

describe('submitSponsoredHostFunction bad-sequence retry', () => {
  const badSeqResult = new xdr.TransactionResult({
    feeCharged: xdr.Int64.fromString('100'),
    result: xdr.TransactionResultResult.txBadSeq(),
    ext: xdr.TransactionResultExt.v0(),
  });

  it('retries up to 3 times on txBadSeq by refetching account, rebuilding, and resimulating', async () => {
    const sponsorPub = Keypair.fromSecret(TEST_SPONSOR_SECRET).publicKey();
    let getAccountCalls = 0;
    let sendCalls = 0;
    let simTxCalls = 0;
    const sleepDelays = [];

    const mockRpc = {
      async getAccount(pub) {
        assert.equal(pub, sponsorPub);
        getAccountCalls += 1;
        return new Account(pub, String(100 + getAccountCalls));
      },
      async simulateTransaction(tx) {
        const op = tx.operations[0];
        if (
          op.type === 'invokeHostFunction' &&
          op.func.type === 'hostFunctionTypeInvokeContract' &&
          op.func.invokeContract.functionName.toString() === 'balance'
        ) {
          return makeMockSimResponse(nativeToScVal(500_000_000n, { type: 'i128' }));
        }
        simTxCalls += 1;
        return makeMockSimResponse(xdr.ScVal.scvVoid());
      },
      async sendTransaction() {
        sendCalls += 1;
        if (sendCalls <= 2) {
          return { status: 'ERROR', errorResult: badSeqResult };
        }
        return { status: 'PENDING', hash: 'f'.repeat(64) };
      },
      async pollTransaction(hash) {
        return {
          status: rpc.Api.GetTransactionStatus.SUCCESS,
          ledger: 555,
          returnValue: nativeToScVal(7n, { type: 'u64' }),
          txHash: hash,
        };
      },
    };

    const validated = validateAjoSponsorPayload(
      makeSettleRoundPayload(),
      AJO_CONTRACT_ID,
      DEFAULT_TOKEN_CONTRACT_ID
    );
    assert.equal(validated.ok, true);

    const res = await submitSponsoredHostFunction({
      hostFunc: validated.hostFunc,
      decodedAuth: validated.decodedAuth,
      sponsorSecret: TEST_SPONSOR_SECRET,
      rpcUrl: 'https://mock.local',
      networkPassphrase: Networks.TESTNET,
      rpcServer: mockRpc,
      sleepFn: async (ms) => {
        sleepDelays.push(ms);
      },
      randomFn: () => 0.5,
    });

    assert.equal(res.success, true);
    assert.equal(res.hash, 'f'.repeat(64));
    assert.equal(getAccountCalls, 3);
    assert.equal(simTxCalls, 3);
    assert.equal(sendCalls, 3);
    assert.equal(sleepDelays.length, 2);
    assert.ok(sleepDelays[0] >= 250 && sleepDelays[1] >= 500);
  });

  it('stops after 3 retries (4 total attempts) when txBadSeq persists', async () => {
    const sponsorPub = Keypair.fromSecret(TEST_SPONSOR_SECRET).publicKey();
    let sendCalls = 0;

    const mockRpc = {
      async getAccount(pub) {
        return new Account(pub, String(200 + sendCalls));
      },
      async simulateTransaction(tx) {
        const op = tx.operations[0];
        if (
          op.type === 'invokeHostFunction' &&
          op.func.type === 'hostFunctionTypeInvokeContract' &&
          op.func.invokeContract.functionName.toString() === 'balance'
        ) {
          return makeMockSimResponse(nativeToScVal(500_000_000n, { type: 'i128' }));
        }
        return makeMockSimResponse(xdr.ScVal.scvVoid());
      },
      async sendTransaction() {
        sendCalls += 1;
        return { status: 'ERROR', errorResult: badSeqResult };
      },
    };

    const validated = validateAjoSponsorPayload(
      makeSettleRoundPayload(),
      AJO_CONTRACT_ID,
      DEFAULT_TOKEN_CONTRACT_ID
    );

    await assert.rejects(
      () =>
        submitSponsoredHostFunction({
          hostFunc: validated.hostFunc,
          decodedAuth: validated.decodedAuth,
          sponsorSecret: TEST_SPONSOR_SECRET,
          rpcUrl: 'https://mock.local',
          networkPassphrase: Networks.TESTNET,
          rpcServer: mockRpc,
          sleepFn: async () => {},
          randomFn: () => 0,
        }),
      (err) => err?.statusCode === 409 && err?.errorCode === 'BAD_SEQUENCE'
    );
    assert.equal(sendCalls, 4);
  });
});

describe('/api/sponsor HTTP handler & rate limits', () => {
  const fakeSubmit = async () => ({
    success: true,
    hash: 'a'.repeat(64),
    status: 'SUCCESS',
    ledger: 1000,
    returnValueXdr: null,
  });

  it('enforces stricter create_circle limit of 3 per address per hour (429 on 4th)', async () => {
    const handler = createSponsorHandler({
      env: { AJO_CONTRACT_ID, SPONSOR_SECRET_KEY: TEST_SPONSOR_SECRET },
      addressLimiter: new SlidingWindowLimiter(50, 60_000),
      createCircleLimiter: new SlidingWindowLimiter(3, 3_600_000),
      ipLimiter: new SlidingWindowLimiter(100, 60_000),
      submitSponsoredHostFunction: fakeSubmit,
    });

    const payload = makeCreateCirclePayload();
    for (let i = 0; i < 3; i += 1) {
      const res = makeMockRes();
      await handler(makeMockReq(payload), res);
      assert.equal(res.statusCode, 200);
      assert.equal(res.json().success, true);
    }

    const fourth = makeMockRes();
    await handler(makeMockReq(payload), fourth);
    assert.equal(fourth.statusCode, 429);
    assert.equal(fourth.json().errorCode, 'RATE_LIMITED');
    assert.ok(Number(fourth.headers['retry-after']) >= 1);
    assert.ok(fourth.json().retryAfterSec >= 1);
  });

  it('refuses create_circle with a non-native token at the HTTP handler level (403)', async () => {
    const handler = createSponsorHandler({
      env: { AJO_CONTRACT_ID, SPONSOR_SECRET_KEY: TEST_SPONSOR_SECRET },
      submitSponsoredHostFunction: fakeSubmit,
    });

    const res = makeMockRes();
    await handler(makeMockReq(makeCreateCirclePayload({ token: AJO_CONTRACT_ID })), res);
    assert.equal(res.statusCode, 403);
    assert.equal(res.json().errorCode, 'UNAUTHORIZED');
  });

  it('enforces standard per-address rate limit on member actions (429 + Retry-After)', async () => {
    const handler = createSponsorHandler({
      env: { AJO_CONTRACT_ID, SPONSOR_SECRET_KEY: TEST_SPONSOR_SECRET },
      addressLimiter: new SlidingWindowLimiter(2, 60_000),
      createCircleLimiter: new SlidingWindowLimiter(3, 3_600_000),
      ipLimiter: new SlidingWindowLimiter(100, 60_000),
      submitSponsoredHostFunction: fakeSubmit,
    });

    const payload = makeMemberCallPayload('join');
    for (let i = 0; i < 2; i += 1) {
      const res = makeMockRes();
      await handler(makeMockReq(payload), res);
      assert.equal(res.statusCode, 200);
    }

    const third = makeMockRes();
    await handler(makeMockReq(payload), third);
    assert.equal(third.statusCode, 429);
    assert.ok(Number(third.headers['retry-after']) >= 1);
  });

  it('maps sponsor-out-of-funds error to HTTP 503 with SPONSOR_OUT_OF_FUNDS code', async () => {
    const handler = createSponsorHandler({
      env: { AJO_CONTRACT_ID, SPONSOR_SECRET_KEY: TEST_SPONSOR_SECRET },
      submitSponsoredHostFunction: async () => {
        throw Object.assign(new Error('Sponsor out of XLM'), {
          statusCode: 503,
          errorCode: 'SPONSOR_OUT_OF_FUNDS',
        });
      },
    });
    const res = makeMockRes();
    await handler(makeMockReq(makeMemberCallPayload('join')), res);
    assert.equal(res.statusCode, 503);
    assert.equal(res.json().errorCode, 'SPONSOR_OUT_OF_FUNDS');
  });
});

describe('/api/fund-account config, WASM verification, logging & faucet caps', () => {
  it('returns 500 SERVER_MISCONFIGURED naming FAUCET_SECRET_KEY when missing (even if SPONSOR_SECRET_KEY is set)', async () => {
    const logged = [];
    const origError = console.error;
    console.error = (...args) => logged.push(args.join(' '));
    try {
      const handler = createFundAccountHandler({
        env: { SPONSOR_SECRET_KEY: TEST_SPONSOR_SECRET },
        verifySmartAccountWasmHash: async () => ({ ok: true }),
      });
      const res = makeMockRes();
      await handler(makeMockReq({ address: SMART_ACCOUNT_1 }), res);
      assert.equal(res.statusCode, 500);
      assert.equal(res.json().errorCode, 'SERVER_MISCONFIGURED');
      assert.match(res.json().error, /FAUCET_SECRET_KEY/);
      assert.ok(!res.json().error.includes(TEST_SPONSOR_SECRET));
      assert.ok(logged.some((line) => line.includes('FAUCET_SECRET_KEY')));
      assert.ok(logged.every((line) => !line.includes(TEST_SPONSOR_SECRET)));
    } finally {
      console.error = origError;
    }
  });

  it('logs "faucet account not found" and "faucet balance too low (have X, need Y)" without secrets', async () => {
    const logged = [];
    const origError = console.error;
    console.error = (...args) => logged.push(args.join(' '));
    try {
      // 1. Account not found
      await assert.rejects(
        () =>
          fundSmartAccountWithXlm({
            recipientContractId: SMART_ACCOUNT_1,
            amountStroops: 1_000_000_000n,
            faucetSecret: TEST_FAUCET_SECRET,
            rpcUrl: 'https://mock.local',
            networkPassphrase: Networks.TESTNET,
            rpcServer: {
              async getAccount() {
                throw new Error('Account not found (404)');
              },
            },
          }),
        (err) => err?.statusCode === 503 && err?.errorCode === 'SPONSOR_OUT_OF_FUNDS'
      );
      assert.ok(logged.some((line) => line.includes('faucet account not found')));

      // 2. Balance too low
      await assert.rejects(
        () =>
          fundSmartAccountWithXlm({
            recipientContractId: SMART_ACCOUNT_1,
            amountStroops: 1_000_000_000n,
            faucetSecret: TEST_FAUCET_SECRET,
            rpcUrl: 'https://mock.local',
            networkPassphrase: Networks.TESTNET,
            rpcServer: {
              async getAccount(pub) {
                return new Account(pub, '10');
              },
              async simulateTransaction() {
                return makeMockSimResponse(nativeToScVal(250_000_000n, { type: 'i128' }));
              },
            },
          }),
        (err) => err?.statusCode === 503 && err?.errorCode === 'SPONSOR_OUT_OF_FUNDS'
      );
      assert.ok(
        logged.some((line) => /faucet balance too low \(have 25 XLM, need 101\.5 XLM\)/.test(line))
      );
      assert.ok(logged.every((line) => !line.includes(TEST_FAUCET_SECRET)));
    } finally {
      console.error = origError;
    }
  });

  it('verifySmartAccountWasmHash rejects mismatched WASM hashes with 403', async () => {
    const fakeRpc = {
      async getContractData() {
        return {
          val: {
            contractData: {
              val: {
                instance: {
                  executable: {
                    type: 'contractExecutableWasm',
                    wasmHash: { toBytes: () => Buffer.alloc(32, 0xbb) },
                  },
                },
              },
            },
          },
        };
      },
    };
    const res = await verifySmartAccountWasmHash({
      contractAddress: SMART_ACCOUNT_1,
      allowedWasmHash: DEFAULT_SMART_ACCOUNT_WASM_HASH,
      rpcServer: fakeRpc,
    });
    assert.equal(res.ok, false);
    assert.equal(res.status, 403);
  });

  it('refuses non-contract G-addresses (400)', async () => {
    const handler = createFundAccountHandler({
      env: { FAUCET_SECRET_KEY: TEST_FAUCET_SECRET },
      verifySmartAccountWasmHash: async () => ({ ok: true }),
      fundSmartAccountWithXlm: async () => ({
        success: true,
        hash: 'b'.repeat(64),
        amountStroops: '1000000000',
      }),
    });
    const res = makeMockRes();
    await handler(makeMockReq({ address: TEST_DEPLOYER_G }), res);
    assert.equal(res.statusCode, 400);
  });

  it('refuses contracts whose WASM hash does not match the pinned smart account (403)', async () => {
    const handler = createFundAccountHandler({
      env: { FAUCET_SECRET_KEY: TEST_FAUCET_SECRET },
      verifySmartAccountWasmHash: async () => ({
        ok: false,
        status: 403,
        error: 'Refused: wrong WASM hash',
      }),
      fundSmartAccountWithXlm: async () => {
        throw new Error('Should not be called');
      },
    });
    const res = makeMockRes();
    await handler(makeMockReq({ address: AJO_CONTRACT_ID }), res);
    assert.equal(res.statusCode, 403);
  });

  it('counts the per-IP daily slot ONLY after a successful transfer', async () => {
    let shouldFail = true;
    const handler = createFundAccountHandler({
      env: { FAUCET_SECRET_KEY: TEST_FAUCET_SECRET, FUND_AMOUNT_XLM: '100' },
      ipDailyLimiter: new SlidingWindowLimiter(1, 24 * 60 * 60 * 1000),
      verifySmartAccountWasmHash: async () => ({ ok: true }),
      fundSmartAccountWithXlm: async () => {
        if (shouldFail) {
          throw Object.assign(new Error('Transient RPC failure'), {
            statusCode: 502,
            errorCode: 'NETWORK_ERROR',
          });
        }
        return {
          success: true,
          hash: 'c'.repeat(64),
          ledger: 123,
          amountStroops: '1000000000',
        };
      },
    });

    // First attempt fails -> must NOT consume the daily IP slot or mark address funded.
    const rFail = makeMockRes();
    await handler(makeMockReq({ address: SMART_ACCOUNT_1 }, { ip: '1.2.3.4' }), rFail);
    assert.equal(rFail.statusCode, 502);

    // Retry from the SAME IP & SAME address succeeds because slot was not consumed!
    shouldFail = false;
    const rOk = makeMockRes();
    await handler(makeMockReq({ address: SMART_ACCOUNT_1 }, { ip: '1.2.3.4' }), rOk);
    assert.equal(rOk.statusCode, 200);
    assert.equal(rOk.json().amountXlm, 100);

    // Second fund for same address (even from a different IP) is blocked (once per address).
    const rDup = makeMockRes();
    await handler(makeMockReq({ address: SMART_ACCOUNT_1 }, { ip: '5.6.7.8' }), rDup);
    assert.equal(rDup.statusCode, 429);
    assert.equal(rDup.json().errorCode, 'ALREADY_FUNDED');

    // Different verified address from same IP '1.2.3.4' NOW hits daily IP cap (slot recorded on success).
    const rCap = makeMockRes();
    await handler(makeMockReq({ address: SMART_ACCOUNT_2 }, { ip: '1.2.3.4' }), rCap);
    assert.equal(rCap.statusCode, 429);
    assert.equal(rCap.json().errorCode, 'RATE_LIMITED');
    assert.ok(Number(rCap.headers['retry-after']) >= 1);
  });
});
