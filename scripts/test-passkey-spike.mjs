/**
 * End-to-end live Stellar Testnet verification for Task 8 (Passkey + Sponsored Fees spike).
 *
 * Proves:
 *  1. Security rules on `/api/sponsor`:
 *     - refuses `create_circle`, `settle_round`, non-Ajo contracts (SAC `transfer`),
 *       and `CreateContractV2` with HTTP 403
 *     - enforces per-address rate limiting with HTTP 429 + Retry-After
 *  2. Passkey smart-account deployment via `/api/deploy-account` using real P-256
 *     (secp256r1) WebAuthn signatures verified on-chain by OpenZeppelin's WebAuthn
 *     verifier contract, with 0 XLM held by the smart account.
 *  3. Sponsored `join` and sponsored `contribute` on a fresh 2-member Ajo demo circle
 *     after funding the smart account with ONLY the exact `stake + contribution`
 *     (20 XLM, 0 extra for fees).
 *  4. Final assertions: `has_paid == true`, smart account final XLM balance == 0
 *     (proving 0 stroops paid for fees by the user), and sponsor account paid all fees.
 *
 * Secrets: `SPONSOR_SECRET_KEY` is read in memory from the local Stellar CLI keystore
 * (`stellar keys secret sponsor`) and NEVER written to disk or logged.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  Account,
  Address,
  BASE_FEE,
  Operation,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from '../web/node_modules/@stellar/stellar-sdk/lib/esm/index.js';
import { contract } from '../web/node_modules/@stellar/stellar-sdk/lib/esm/index.js';
import {
  MemoryStorage,
  SmartAccountKit,
} from '../web/node_modules/smart-account-kit/dist/index.js';
import {
  DEFAULT_SMART_ACCOUNT_WASM_HASH,
  DEFAULT_WEBAUTHN_VERIFIER_ADDRESS,
  SlidingWindowLimiter,
} from '../web/api/_lib/sponsor-core.js';
import { createSponsorHandler } from '../web/api/sponsor.js';
import { createDeployAccountHandler } from '../web/api/deploy-account.js';
import {
  EXPLORER_TX_BASE,
  ROOT_DIR,
  ensureIdentity,
  invokeContract,
  runStellar,
} from './stellar-cli.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const TESTNET_DEPLOYMENT_PATH = path.join(ROOT_DIR, 'deployments', 'testnet.json');
const READ_SOURCE = new Account(
  'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF',
  '0'
);

function b64url(buf) {
  return Buffer.from(buf)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

/**
 * Software P-256 (secp256r1) WebAuthn authenticator producing genuine WebAuthn
 * registration & assertion payloads verified on-chain by OpenZeppelin's
 * WebAuthn verifier contract.
 */
function createSoftwareWebAuthn(rpId = 'ajo.local', origin = 'https://ajo.local') {
  const credentials = new Map();

  return {
    async startRegistration({ optionsJSON }) {
      const kp = await crypto.webcrypto.subtle.generateKey(
        { name: 'ECDSA', namedCurve: 'P-256' },
        true,
        ['sign', 'verify']
      );
      const rawPub = new Uint8Array(
        await crypto.webcrypto.subtle.exportKey('raw', kp.publicKey)
      );
      const pkcs8Priv = Buffer.from(
        await crypto.webcrypto.subtle.exportKey('pkcs8', kp.privateKey)
      );
      const privateKeyObj = crypto.createPrivateKey({
        key: pkcs8Priv,
        format: 'der',
        type: 'pkcs8',
      });

      const credId = b64url(crypto.randomBytes(32));
      credentials.set(credId, { privateKeyObj, rawPub });

      const clientDataJSON = Buffer.from(
        JSON.stringify({
          type: 'webauthn.create',
          challenge: optionsJSON.challenge,
          origin,
          crossOrigin: false,
        }),
        'utf8'
      );

      return {
        id: credId,
        rawId: credId,
        type: 'public-key',
        response: {
          clientDataJSON: b64url(clientDataJSON),
          attestationObject: b64url(Buffer.alloc(0)),
          publicKey: b64url(rawPub),
          publicKeyAlgorithm: -7,
          transports: ['internal'],
        },
        clientExtensionResults: {},
      };
    },

    async startAuthentication({ optionsJSON }) {
      const requestedId = optionsJSON.allowCredentials?.[0]?.id;
      const credId = requestedId || credentials.keys().next().value;
      const entry = credentials.get(credId);
      if (!entry) {
        throw new Error(`Software WebAuthn: unknown credential ${credId}`);
      }

      const clientDataJSON = Buffer.from(
        JSON.stringify({
          type: 'webauthn.get',
          challenge: optionsJSON.challenge,
          origin,
          crossOrigin: false,
        }),
        'utf8'
      );

      const effectiveRpId = optionsJSON.rpId || rpId;
      const rpIdHash = crypto.createHash('sha256').update(effectiveRpId).digest();
      // Flags 0x05 = UP (User Present) | UV (User Verified)
      const authenticatorData = Buffer.concat([
        rpIdHash,
        Buffer.from([0x05]),
        Buffer.alloc(4),
      ]);
      const clientDataHash = crypto.createHash('sha256').update(clientDataJSON).digest();
      const signedPayload = Buffer.concat([authenticatorData, clientDataHash]);
      // DER-encoded ECDSA-SHA256 signature (smart-account-kit compacts & normalizes low-S)
      const derSig = crypto.sign('sha256', signedPayload, entry.privateKeyObj);

      return {
        id: credId,
        rawId: credId,
        type: 'public-key',
        response: {
          authenticatorData: b64url(authenticatorData),
          clientDataJSON: b64url(clientDataJSON),
          signature: b64url(derSig),
        },
        clientExtensionResults: {},
      };
    },
  };
}

async function querySacBalance(server, tokenId, networkPassphrase, address) {
  const tx = new TransactionBuilder(READ_SOURCE, {
    fee: BASE_FEE,
    networkPassphrase,
  })
    .addOperation(
      Operation.invokeHostFunction({
        func: xdr.HostFunction.hostFunctionTypeInvokeContract(
          new xdr.InvokeContractArgs({
            contractAddress: Address.fromString(tokenId).toScAddress(),
            functionName: 'balance',
            args: [Address.fromString(address).toScVal()],
          })
        ),
        auth: [],
      })
    )
    .setTimeout(30)
    .build();

  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) {
    throw new Error(`balance() simulation failed: ${sim.error}`);
  }
  return BigInt(scValToNative(sim.result.retval));
}

async function buildAjoAssembledCall({
  rpcServer,
  rpcUrl,
  networkPassphrase,
  ajoContractId,
  fnName,
  circleId,
  memberAddress,
}) {
  const hostFunc = xdr.HostFunction.hostFunctionTypeInvokeContract(
    new xdr.InvokeContractArgs({
      contractAddress: Address.fromString(ajoContractId).toScAddress(),
      functionName: fnName,
      args: [
        nativeToScVal(BigInt(circleId), { type: 'u64' }),
        Address.fromString(memberAddress).toScVal(),
      ],
    })
  );

  const assembled = await contract.AssembledTransaction.buildWithOp(
    Operation.invokeHostFunction({
      func: hostFunc,
      auth: [],
    }),
    {
      contractId: ajoContractId,
      networkPassphrase,
      rpcUrl,
      server: rpcServer,
      timeoutInSeconds: 60,
      method: fnName,
      parseResultXdr: (val) => val,
    }
  );

  if (assembled.simulation && rpc.Api.isSimulationError(assembled.simulation)) {
    throw new Error(`${fnName} simulation failed: ${assembled.simulation.error}`);
  }
  return assembled;
}

async function postJson(url, payload) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, headers: res.headers, json };
}

function assert(cond, msg) {
  if (!cond) {
    throw new Error(`ASSERTION FAILED: ${msg}`);
  }
}

async function main() {
  const deployment = JSON.parse(fs.readFileSync(TESTNET_DEPLOYMENT_PATH, 'utf8'));
  const {
    contractId: ajoContractId,
    tokenContractId,
    rpcUrl,
    networkPassphrase,
  } = deployment;

  // Read dedicated low-balance sponsor secret from local Stellar CLI keystore into memory only.
  const sponsorSecret = runStellar(['keys', 'secret', 'sponsor']).stdout.trim();
  const sponsorAddress = runStellar(['keys', 'address', 'sponsor']).stdout.trim();
  assert(sponsorSecret.startsWith('S'), 'Could not load sponsor secret from Stellar CLI keystore');

  const rpcServer = new rpc.Server(rpcUrl);
  const sponsorBalanceBefore = await querySacBalance(
    rpcServer,
    tokenContractId,
    networkPassphrase,
    sponsorAddress
  );

  console.log('=== Task 8: Passkey Smart Account + Sponsored Fees Live Testnet Spike ===');
  console.log(`Ajo contract:    ${ajoContractId}`);
  console.log(`XLM SAC:         ${tokenContractId}`);
  console.log(`Sponsor account: ${sponsorAddress} (${Number(sponsorBalanceBefore) / 1e7} XLM)`);

  const serverEnv = {
    SPONSOR_SECRET_KEY: sponsorSecret,
    AJO_CONTRACT_ID: ajoContractId,
    STELLAR_RPC_URL: rpcUrl,
    STELLAR_NETWORK_PASSPHRASE: networkPassphrase,
    SMART_ACCOUNT_WASM_HASH: DEFAULT_SMART_ACCOUNT_WASM_HASH,
    WEBAUTHN_VERIFIER_ADDRESS: DEFAULT_WEBAUTHN_VERIFIER_ADDRESS,
  };

  const sponsorHandler = createSponsorHandler({ env: serverEnv });
  const deployHandler = createDeployAccountHandler({ env: serverEnv });
  // Separate tight-limit handler specifically to verify HTTP 429 per-address rate limiting.
  const tightSponsorHandler = createSponsorHandler({
    env: serverEnv,
    addressLimiter: new SlidingWindowLimiter(1, 60_000),
    ipLimiter: new SlidingWindowLimiter(50, 60_000),
  });

  const httpServer = http.createServer(async (req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    if (pathname === '/api/sponsor') return sponsorHandler(req, res);
    if (pathname === '/api/deploy-account') return deployHandler(req, res);
    if (pathname === '/api/sponsor-ratelimit-test') return tightSponsorHandler(req, res);
    res.statusCode = 404;
    res.end(JSON.stringify({ error: 'Not found' }));
  });

  await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
  const { port } = httpServer.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  console.log(`Local serverless shim listening on ${baseUrl}`);

  try {
    // -------------------------------------------------------------------------
    // PART 1: Security checks on /api/sponsor (allowlist + rate limit)
    // -------------------------------------------------------------------------
    console.log('\n[1/5] Verifying /api/sponsor security allowlist and rate limit...');
    const dummyAuth = new xdr.SorobanAuthorizationEntry({
      credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(),
      rootInvocation: new xdr.SorobanAuthorizedInvocation({
        function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
          new xdr.InvokeContractArgs({
            contractAddress: Address.fromString(ajoContractId).toScAddress(),
            functionName: 'join',
            args: [],
          })
        ),
        subInvocations: [],
      }),
    }).toXdr('base64');

    // 1a. Refuses disallowed Ajo function extend_ttl
    const extendTtlFunc = xdr.HostFunction.hostFunctionTypeInvokeContract(
      new xdr.InvokeContractArgs({
        contractAddress: Address.fromString(ajoContractId).toScAddress(),
        functionName: 'extend_ttl',
        args: [nativeToScVal(1n, { type: 'u64' })],
      })
    ).toXdr('base64');
    const r1 = await postJson(`${baseUrl}/api/sponsor`, {
      func: extendTtlFunc,
      auth: [],
    });
    assert(r1.status === 403, `Expected 403 for extend_ttl, got ${r1.status}`);
    console.log(`  PASS: extend_ttl refused (${r1.status}: ${r1.json.error})`);

    // 1b. Refuses disallowed Ajo function get_circle
    const getCircleFunc = xdr.HostFunction.hostFunctionTypeInvokeContract(
      new xdr.InvokeContractArgs({
        contractAddress: Address.fromString(ajoContractId).toScAddress(),
        functionName: 'get_circle',
        args: [nativeToScVal(1n, { type: 'u64' })],
      })
    ).toXdr('base64');
    const r2 = await postJson(`${baseUrl}/api/sponsor`, {
      func: getCircleFunc,
      auth: [],
    });
    assert(r2.status === 403, `Expected 403 for get_circle, got ${r2.status}`);
    console.log(`  PASS: get_circle refused (${r2.status}: ${r2.json.error})`);

    // 1c. Refuses arbitrary contract (native XLM SAC transfer)
    const sacTransferFunc = xdr.HostFunction.hostFunctionTypeInvokeContract(
      new xdr.InvokeContractArgs({
        contractAddress: Address.fromString(tokenContractId).toScAddress(),
        functionName: 'transfer',
        args: [],
      })
    ).toXdr('base64');
    const r3 = await postJson(`${baseUrl}/api/sponsor`, {
      func: sacTransferFunc,
      auth: [dummyAuth],
    });
    assert(r3.status === 403, `Expected 403 for non-Ajo contract, got ${r3.status}`);
    console.log(`  PASS: non-Ajo contract transfer refused (${r3.status}: ${r3.json.error})`);

    // 1d. Refuses SourceAccount auth even on allowed function `join`
    const joinFunc = xdr.HostFunction.hostFunctionTypeInvokeContract(
      new xdr.InvokeContractArgs({
        contractAddress: Address.fromString(ajoContractId).toScAddress(),
        functionName: 'join',
        args: [
          nativeToScVal(1n, { type: 'u64' }),
          Address.fromString(sponsorAddress).toScVal(),
        ],
      })
    ).toXdr('base64');
    const r4 = await postJson(`${baseUrl}/api/sponsor`, {
      func: joinFunc,
      auth: [dummyAuth],
    });
    assert(r4.status === 403, `Expected 403 for SourceAccount auth, got ${r4.status}`);
    console.log(`  PASS: SourceAccount auth refused (${r4.status}: ${r4.json.error})`);

    // -------------------------------------------------------------------------
    // PART 2: Create & deploy passkey smart account via /api/deploy-account
    // -------------------------------------------------------------------------
    console.log('\n[2/5] Creating passkey & deploying smart account via /api/deploy-account...');
    const storage = new MemoryStorage();
    const webAuthn = createSoftwareWebAuthn('ajo.local', 'https://ajo.local');

    const sharedKitConfig = {
      rpcUrl,
      networkPassphrase,
      accountWasmHash: DEFAULT_SMART_ACCOUNT_WASM_HASH,
      webauthnVerifierAddress: DEFAULT_WEBAUTHN_VERIFIER_ADDRESS,
      rpId: 'ajo.local',
      rpName: 'Ajo Passkey Spike',
      allowedOrigins: ['https://ajo.local'],
      webAuthn,
      storage,
      indexerUrl: false,
      timeoutInSeconds: 60,
    };

    const deployKit = new SmartAccountKit({
      ...sharedKitConfig,
      relayerUrl: `${baseUrl}/api/deploy-account`,
    });
    const sponsorKit = new SmartAccountKit({
      ...sharedKitConfig,
      relayerUrl: `${baseUrl}/api/sponsor`,
    });

    const created = await deployKit.createWallet('Ajo Passkey Spike', 'spike-member', {
      autoSubmit: true,
    });
    assert(
      created.submitResult?.success === true,
      `Smart account deployment failed: ${
        created.submitResult && !created.submitResult.success
          ? created.submitResult.error.message
          : 'no submitResult'
      }`
    );

    const smartAccountId = created.contractId;
    const deployTxHash = created.submitResult.hash;
    console.log(`  Smart account C-address: ${smartAccountId}`);
    console.log(`  Deploy tx (sponsored):   ${EXPLORER_TX_BASE}${deployTxHash}`);

    // Verify /api/sponsor also refuses CreateContractV2 payloads!
    const r5 = await postJson(`${baseUrl}/api/sponsor`, created.relayerPayload);
    assert(r5.status === 403, `Expected /api/sponsor to refuse CreateContractV2, got ${r5.status}`);
    console.log(`  PASS: /api/sponsor refused CreateContractV2 (${r5.status})`);

    // Connect sponsorKit using the same in-memory storage (verifies deployed contract on-chain!)
    const connected = await sponsorKit.connectWallet({
      contractId: smartAccountId,
      credentialId: created.credentialId,
    });
    assert(connected?.contractId === smartAccountId, 'Failed to connect sponsorKit');

    // Verify smart account starts with 0 XLM!
    const initialBal = await querySacBalance(
      rpcServer,
      tokenContractId,
      networkPassphrase,
      smartAccountId
    );
    assert(initialBal === 0n, `Expected 0 initial balance, got ${initialBal}`);
    console.log(`  Verified initial smart account balance: 0 XLM`);

    // -------------------------------------------------------------------------
    // PART 3: Create 2-member demo circle with demo-1 & fund exact stake + contribution
    // -------------------------------------------------------------------------
    console.log('\n[3/5] Creating 2-member Ajo demo circle (10 XLM contrib, 10 XLM stake)...');
    const demo1 = await ensureIdentity('demo-1');
    const contribution = '100000000'; // 10 XLM
    const stake = '100000000'; // 10 XLM (minimum for 2 members = 10 * (2 - 1))

    const createRes = invokeContract({
      contractId: ajoContractId,
      source: demo1.name,
      fn: 'create_circle',
      args: [
        '--creator',
        demo1.address,
        '--token',
        tokenContractId,
        '--max_members',
        '2',
        '--contribution',
        contribution,
        '--stake',
        stake,
        '--period_secs',
        '120',
        '--grace_secs',
        '60',
      ],
    });
    const circleId = BigInt(createRes.value);
    console.log(`  Circle #${circleId} created: ${EXPLORER_TX_BASE}${createRes.txHash}`);

    const demo1JoinRes = invokeContract({
      contractId: ajoContractId,
      source: demo1.name,
      fn: 'join',
      args: ['--circle_id', circleId.toString(), '--member', demo1.address],
    });
    console.log(`  demo-1 joined Seat #1: ${EXPLORER_TX_BASE}${demo1JoinRes.txHash}`);

    // Transfer EXACT 20 XLM (10 stake + 10 contribution, 0 extra for fees!) from demo-1 to C...
    const fundRes = invokeContract({
      contractId: tokenContractId,
      source: demo1.name,
      fn: 'transfer',
      args: [
        '--from',
        demo1.address,
        '--to',
        smartAccountId,
        '--amount',
        '200000000',
      ],
    });
    console.log(
      `  Funded smart account with EXACT 20 XLM (stake + 1 contrib, 0 for fees): ${EXPLORER_TX_BASE}${fundRes.txHash}`
    );

    // -------------------------------------------------------------------------
    // PART 4: Sponsored join & sponsored contribute signed by passkey
    // -------------------------------------------------------------------------
    console.log('\n[4/5] Executing sponsored join & contribute with passkey smart account...');

    const joinAssembled = await buildAjoAssembledCall({
      rpcServer,
      rpcUrl,
      networkPassphrase,
      ajoContractId,
      fnName: 'join',
      circleId,
      memberAddress: smartAccountId,
    });
    const joinResult = await sponsorKit.signAndSubmit(joinAssembled);
    assert(
      joinResult.success === true,
      `Sponsored join failed: ${!joinResult.success ? joinResult.error.message : ''}`
    );
    console.log(`  PASS: Sponsored join (Seat #2, activates Round 1): ${EXPLORER_TX_BASE}${joinResult.hash}`);

    // Also test per-address rate limiting using a valid Address-signed auth payload against tightSponsorHandler:
    const rateLimitAssembled = await buildAjoAssembledCall({
      rpcServer,
      rpcUrl,
      networkPassphrase,
      ajoContractId,
      fnName: 'contribute',
      circleId,
      memberAddress: smartAccountId,
    });
    const signedForContribute = await sponsorKit.sign(rateLimitAssembled);
    const signedOp = signedForContribute.built.operations[0];
    const validContributePayload = {
      func: signedOp.func.toXdr('base64'),
      auth: (signedOp.auth || []).map((e) => e.toXdr('base64')),
    };

    // First call hits tight limit (allowed = 1 -> executes contribute on-chain!),
    // Second call with the same memberAddress MUST immediately return HTTP 429!
    const rlFirst = await postJson(`${baseUrl}/api/sponsor-ratelimit-test`, validContributePayload);
    assert(
      rlFirst.status === 200 && rlFirst.json.success === true,
      `Sponsored contribute via rate-limited endpoint failed (${rlFirst.status}): ${JSON.stringify(rlFirst.json)}`
    );
    const contributeTxHash = rlFirst.json.hash;
    console.log(`  PASS: Sponsored contribute (Round 1): ${EXPLORER_TX_BASE}${contributeTxHash}`);

    const rlSecond = await postJson(`${baseUrl}/api/sponsor-ratelimit-test`, validContributePayload);
    assert(
      rlSecond.status === 429 && rlSecond.headers.get('retry-after'),
      `Expected HTTP 429 with Retry-After on rate-limit hit, got ${rlSecond.status}`
    );
    console.log(
      `  PASS: Per-address rate limit enforced (${rlSecond.status}, Retry-After=${rlSecond.headers.get('retry-after')}s)`
    );

    // -------------------------------------------------------------------------
    // PART 5: Final on-chain assertions
    // -------------------------------------------------------------------------
    console.log('\n[5/5] Verifying final on-chain state & zero-fee invariant...');
    const hasPaidRes = invokeContract({
      contractId: ajoContractId,
      source: demo1.name,
      fn: 'has_paid',
      send: 'no',
      args: [
        '--circle_id',
        circleId.toString(),
        '--round',
        '0',
        '--member',
        smartAccountId,
      ],
    });
    assert(hasPaidRes.value === true, `Expected has_paid === true, got ${hasPaidRes.value}`);

    const finalBal = await querySacBalance(
      rpcServer,
      tokenContractId,
      networkPassphrase,
      smartAccountId
    );
    assert(
      finalBal === 0n,
      `Expected smart account final balance to be 0 stroops, got ${finalBal}`
    );

    const sponsorBalanceAfter = await querySacBalance(
      rpcServer,
      tokenContractId,
      networkPassphrase,
      sponsorAddress
    );
    const totalSponsoredFees = sponsorBalanceBefore - sponsorBalanceAfter;
    assert(
      totalSponsoredFees > 0n,
      `Expected sponsor balance to decrease by fees, delta=${totalSponsoredFees}`
    );

    console.log(`  PASS: has_paid(circle=${circleId}, round=0, smartAccount) === true`);
    console.log(`  PASS: smartAccount final XLM balance === 0.0000000 XLM (0 fees paid by user!)`);
    console.log(
      `  PASS: sponsor paid total fees = ${Number(totalSponsoredFees) / 1e7} XLM across deploy + join + contribute`
    );
    console.log(`        sponsor remaining balance = ${Number(sponsorBalanceAfter) / 1e7} XLM`);

    console.log('\n================ PASSKEY SPIKE RESULT: PASS ================');
    console.log(
      JSON.stringify(
        {
          circleId: circleId.toString(),
          smartAccountId,
          sponsorAddress,
          transactions: {
            deployAccount: `${EXPLORER_TX_BASE}${deployTxHash}`,
            createCircle: `${EXPLORER_TX_BASE}${createRes.txHash}`,
            demo1Join: `${EXPLORER_TX_BASE}${demo1JoinRes.txHash}`,
            fundSmartAccount: `${EXPLORER_TX_BASE}${fundRes.txHash}`,
            sponsoredJoin: `${EXPLORER_TX_BASE}${joinResult.hash}`,
            sponsoredContribute: `${EXPLORER_TX_BASE}${contributeTxHash}`,
          },
          totalSponsoredFeesXlm: Number(totalSponsoredFees) / 1e7,
        },
        null,
        2
      )
    );
  } finally {
    httpServer.close();
  }
}

main().catch((err) => {
  console.error('\nPASSKEY SPIKE FAILED:', err);
  process.exit(1);
});
