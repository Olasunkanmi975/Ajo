import {
  Account,
  Address,
  BASE_FEE,
  Keypair,
  Operation,
  StrKey,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from '@stellar/stellar-sdk';

export const DEFAULT_RPC_URL = 'https://soroban-testnet.stellar.org';
export const DEFAULT_NETWORK_PASSPHRASE = 'Test SDF Network ; September 2015';
export const DEFAULT_TOKEN_CONTRACT_ID =
  'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC';
export const DEFAULT_SMART_ACCOUNT_WASM_HASH =
  'c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1';
export const DEFAULT_WEBAUTHN_VERIFIER_ADDRESS =
  'CC7EKIHQP3TN4CARQDND6CEOY2UXLWWC2X5GHTD5NLAT7BG5GPZIOM3F';

export const MEMBER_AJO_FUNCTIONS = new Set([
  'join',
  'leave',
  'contribute',
  'claim_payout',
  'withdraw_stake',
]);

export const ALLOWED_AJO_FUNCTIONS = new Set([
  ...MEMBER_AJO_FUNCTIONS,
  'settle_round',
  'create_circle',
]);

const DEFAULT_MAX_FEE_STROOPS = 5_000_000n; // 0.5 XLM safety cap per sponsored tx
const DEFAULT_FUND_AMOUNT_XLM = 100;
const STROOPS_PER_XLM = 10_000_000n;
const MIN_SPONSOR_RESERVE_STROOPS = 10_000_000n; // 1 XLM minimum reserve buffer
const SIMULATION_RETRIES = 4;

const READ_SOURCE = new Account(
  'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF',
  '0'
);

/**
 * Simple in-memory sliding-window rate limiter.
 * Effective per warm serverless instance (and in local tests); for multi-region
 * production scale this would move to Upstash Redis / Vercel KV.
 */
export class SlidingWindowLimiter {
  constructor(maxRequests, windowMs) {
    this.maxRequests = maxRequests;
    this.windowMs = windowMs;
    this.buckets = new Map();
  }

  check(key, now = Date.now()) {
    const cutoff = now - this.windowMs;
    const prev = this.buckets.get(key) ?? [];
    const recent = prev.filter((ts) => ts > cutoff);

    if (recent.length >= this.maxRequests) {
      const oldest = recent[0];
      const retryAfterSec = Math.max(1, Math.ceil((oldest + this.windowMs - now) / 1000));
      this.buckets.set(key, recent);
      return { allowed: false, remaining: 0, retryAfterSec };
    }

    recent.push(now);
    this.buckets.set(key, recent);

    if (this.buckets.size > 500) {
      for (const [k, list] of this.buckets.entries()) {
        const pruned = list.filter((ts) => ts > cutoff);
        if (pruned.length === 0) this.buckets.delete(k);
        else this.buckets.set(k, pruned);
      }
    }

    return {
      allowed: true,
      remaining: Math.max(0, this.maxRequests - recent.length),
      retryAfterSec: 0,
    };
  }
}

export function getServerConfig(env = process.env) {
  const sponsorSecret = (env.SPONSOR_SECRET_KEY || '').trim();
  const faucetSecret = (env.FAUCET_SECRET_KEY || sponsorSecret).trim();
  const ajoContractId = (env.AJO_CONTRACT_ID || env.VITE_AJO_CONTRACT_ID || '').trim();
  const tokenContractId = (
    env.TOKEN_CONTRACT_ID ||
    env.VITE_AJO_TOKEN_ID ||
    DEFAULT_TOKEN_CONTRACT_ID
  ).trim();
  const rpcUrl = (env.STELLAR_RPC_URL || env.VITE_STELLAR_RPC_URL || DEFAULT_RPC_URL).trim();
  const networkPassphrase = (
    env.STELLAR_NETWORK_PASSPHRASE ||
    env.VITE_STELLAR_NETWORK_PASSPHRASE ||
    DEFAULT_NETWORK_PASSPHRASE
  ).trim();
  const smartAccountWasmHash = (
    env.SMART_ACCOUNT_WASM_HASH || DEFAULT_SMART_ACCOUNT_WASM_HASH
  )
    .trim()
    .toLowerCase();
  const webauthnVerifierAddress = (
    env.WEBAUTHN_VERIFIER_ADDRESS || DEFAULT_WEBAUTHN_VERIFIER_ADDRESS
  ).trim();
  const maxFeeStroops = BigInt(env.SPONSOR_MAX_FEE_STROOPS || DEFAULT_MAX_FEE_STROOPS);

  const rawFundXlm = Number(env.FUND_AMOUNT_XLM || DEFAULT_FUND_AMOUNT_XLM);
  const fundAmountXlm =
    Number.isFinite(rawFundXlm) && rawFundXlm > 0 && rawFundXlm <= 1000
      ? rawFundXlm
      : DEFAULT_FUND_AMOUNT_XLM;
  const fundAmountStroops = BigInt(Math.round(fundAmountXlm * Number(STROOPS_PER_XLM)));

  return {
    sponsorSecret,
    faucetSecret,
    ajoContractId,
    tokenContractId,
    rpcUrl,
    networkPassphrase,
    smartAccountWasmHash,
    webauthnVerifierAddress,
    maxFeeStroops,
    fundAmountXlm,
    fundAmountStroops,
  };
}

export function getClientIp(req) {
  const forwarded = req?.headers?.['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim();
  }
  const realIp = req?.headers?.['x-real-ip'];
  if (typeof realIp === 'string' && realIp.trim()) {
    return realIp.trim();
  }
  return req?.socket?.remoteAddress || 'unknown';
}

export async function parseJsonBody(req, maxBytes = 64 * 1024) {
  if (req.body && typeof req.body === 'object') {
    return req.body;
  }
  if (typeof req.body === 'string') {
    return JSON.parse(req.body);
  }
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) {
      throw new Error('Request body too large');
    }
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  return JSON.parse(raw);
}

function extractAddressCredentials(credentials) {
  if (credentials.type === 'sorobanCredentialsAddress') {
    return credentials.address;
  }
  if (credentials.type === 'sorobanCredentialsAddressV2') {
    return credentials.addressV2;
  }
  return null;
}

/**
 * Strictly validates that `{ func, auth }` invokes ONLY one of the seven allowed
 * Ajo contract functions (`join`, `leave`, `contribute`, `claim_payout`,
 * `withdraw_stake`, `settle_round`, `create_circle`) on the configured Ajo
 * contract ID, with Address/AddressV2 auth matching the acting user (or empty
 * auth for permissionless `settle_round`), and NEVER SourceAccount credentials.
 */
export function validateAjoSponsorPayload({ func, auth }, allowedContractId) {
  if (!allowedContractId || !StrKey.isValidContract(allowedContractId)) {
    return { ok: false, status: 500, error: 'Server missing valid AJO_CONTRACT_ID configuration' };
  }
  if (typeof func !== 'string' || !func.trim()) {
    return { ok: false, status: 400, error: 'Missing base64 HostFunction in "func"' };
  }
  if (!Array.isArray(auth)) {
    return {
      ok: false,
      status: 400,
      error: 'Expected "auth" to be an array of base64 SorobanAuthorizationEntry items',
    };
  }

  let hostFunc;
  try {
    hostFunc = xdr.HostFunction.fromXdr(func, 'base64');
  } catch {
    return { ok: false, status: 400, error: 'Invalid base64 HostFunction XDR' };
  }

  if (hostFunc.type !== 'hostFunctionTypeInvokeContract') {
    return {
      ok: false,
      status: 403,
      error: `Refused host function type "${hostFunc.type}": only Ajo contract invocations are sponsored`,
    };
  }

  const invokeArgs = hostFunc.invokeContract;
  let targetContract;
  try {
    targetContract = Address.fromScAddress(invokeArgs.contractAddress).toString();
  } catch {
    return { ok: false, status: 400, error: 'Invalid target contract address in HostFunction' };
  }

  if (targetContract !== allowedContractId) {
    return {
      ok: false,
      status: 403,
      error: `Refused target contract ${targetContract}: sponsor only allows the Ajo contract`,
    };
  }

  const fnName = invokeArgs.functionName.toString();
  if (!ALLOWED_AJO_FUNCTIONS.has(fnName)) {
    return {
      ok: false,
      status: 403,
      error: `Refused function "${fnName}": sponsor only allows create_circle, join, leave, contribute, settle_round, claim_payout, and withdraw_stake`,
    };
  }

  const args = invokeArgs.args || [];
  let actorAddress = null;

  if (MEMBER_AJO_FUNCTIONS.has(fnName)) {
    // `(circle_id: u64, member: Address)`
    if (args.length !== 2 || args[0].type !== 'scvU64' || args[1].type !== 'scvAddress') {
      return {
        ok: false,
        status: 400,
        error: `Invalid arguments for "${fnName}": expected (circle_id: u64, member: Address)`,
      };
    }
    actorAddress = Address.fromScVal(args[1]).toString();
  } else if (fnName === 'create_circle') {
    // `(creator: Address, token: Address, max_members: u32, contribution: i128, stake: i128, period_secs: u64, grace_secs: u64)`
    if (
      args.length !== 7 ||
      args[0].type !== 'scvAddress' ||
      args[1].type !== 'scvAddress' ||
      args[2].type !== 'scvU32' ||
      args[3].type !== 'scvI128' ||
      args[4].type !== 'scvI128' ||
      args[5].type !== 'scvU64' ||
      args[6].type !== 'scvU64'
    ) {
      return {
        ok: false,
        status: 400,
        error:
          'Invalid arguments for "create_circle": expected (creator, token, max_members, contribution, stake, period_secs, grace_secs)',
      };
    }
    actorAddress = Address.fromScVal(args[0]).toString();
  } else if (fnName === 'settle_round') {
    // `(circle_id: u64)` — permissionless, must carry zero auth entries
    if (args.length !== 1 || args[0].type !== 'scvU64') {
      return {
        ok: false,
        status: 400,
        error: 'Invalid arguments for "settle_round": expected (circle_id: u64)',
      };
    }
    if (auth.length !== 0) {
      return {
        ok: false,
        status: 403,
        error: 'Refused auth entries on permissionless "settle_round"',
      };
    }
    return {
      ok: true,
      hostFunc,
      decodedAuth: [],
      fnName,
      memberAddress: null,
    };
  }

  // Authenticated Ajo calls require 1-2 Address/AddressV2 auth entries belonging to actorAddress.
  if (auth.length === 0 || auth.length > 2) {
    return {
      ok: false,
      status: 400,
      error: `Expected 1-2 auth entries for "${fnName}"`,
    };
  }

  const decodedAuth = [];
  for (const entryB64 of auth) {
    if (typeof entryB64 !== 'string' || !entryB64.trim()) {
      return { ok: false, status: 400, error: 'Each auth entry must be a base64 XDR string' };
    }
    let entry;
    try {
      entry = xdr.SorobanAuthorizationEntry.fromXdr(entryB64, 'base64');
    } catch {
      return { ok: false, status: 400, error: 'Invalid base64 SorobanAuthorizationEntry XDR' };
    }

    const addressCreds = extractAddressCredentials(entry.credentials);
    if (!addressCreds) {
      return {
        ok: false,
        status: 403,
        error: `Refused auth credential type "${entry.credentials.type}": only Address/AddressV2 credentials are allowed`,
      };
    }

    const authAddr = Address.fromScAddress(addressCreds.address).toString();
    if (authAddr !== actorAddress) {
      return {
        ok: false,
        status: 403,
        error: `Auth entry signer ${authAddr} does not match acting address ${actorAddress}`,
      };
    }

    const rootFn = entry.rootInvocation?.function;
    if (!rootFn || rootFn.type !== 'sorobanAuthorizedFunctionTypeContractFn') {
      return {
        ok: false,
        status: 403,
        error: 'Refused auth entry: root invocation must be a contract function call',
      };
    }

    const rootContract = Address.fromScAddress(rootFn.contractFn.contractAddress).toString();
    const rootFnName = rootFn.contractFn.functionName.toString();
    if (rootContract !== allowedContractId || rootFnName !== fnName) {
      return {
        ok: false,
        status: 403,
        error: `Refused auth entry targeting ${rootContract}::${rootFnName}`,
      };
    }

    decodedAuth.push(entry);
  }

  return {
    ok: true,
    hostFunc,
    decodedAuth,
    fnName,
    memberAddress: actorAddress,
  };
}

/**
 * Strictly validates that `{ func, auth }` deploys ONLY an OpenZeppelin passkey
 * smart account with the pinned WASM hash and pinned WebAuthn verifier contract.
 */
export function validateSmartAccountDeployPayload(
  { func, auth },
  { allowedWasmHash, allowedWebauthnVerifier }
) {
  if (typeof func !== 'string' || !func.trim()) {
    return { ok: false, status: 400, error: 'Missing base64 HostFunction in "func"' };
  }
  if (!Array.isArray(auth) || auth.length !== 1) {
    return {
      ok: false,
      status: 400,
      error: 'Expected "auth" to contain exactly 1 base64 SorobanAuthorizationEntry',
    };
  }

  let hostFunc;
  try {
    hostFunc = xdr.HostFunction.fromXdr(func, 'base64');
  } catch {
    return { ok: false, status: 400, error: 'Invalid base64 HostFunction XDR' };
  }

  if (hostFunc.type !== 'hostFunctionTypeCreateContractV2') {
    return {
      ok: false,
      status: 403,
      error: `Refused host function type "${hostFunc.type}": only CreateContractV2 smart-account deploys are allowed`,
    };
  }

  const createV2 = hostFunc.createContractV2;
  if (createV2.executable.type !== 'contractExecutableWasm') {
    return { ok: false, status: 403, error: 'Refused: executable must be a WASM contract' };
  }

  const wasmHashHex = xdr.encodeBytes(createV2.executable.wasmHash.toBytes(), 'hex').toLowerCase();
  if (wasmHashHex !== allowedWasmHash.toLowerCase()) {
    return {
      ok: false,
      status: 403,
      error: `Refused WASM hash ${wasmHashHex}: only the pinned OpenZeppelin smart account WASM is allowed`,
    };
  }

  const ctorArgs = createV2.constructorArgs || [];
  if (ctorArgs.length < 1) {
    return { ok: false, status: 400, error: 'Missing smart account constructor args' };
  }
  try {
    const signersNative = scValToNative(ctorArgs[0]);
    if (!Array.isArray(signersNative) || signersNative.length === 0 || signersNative.length > 2) {
      return { ok: false, status: 403, error: 'Refused: unexpected initial signer count' };
    }
    for (const signer of signersNative) {
      if (
        !Array.isArray(signer) ||
        signer[0] !== 'External' ||
        signer[1] !== allowedWebauthnVerifier
      ) {
        return {
          ok: false,
          status: 403,
          error: 'Refused: smart account initial signer must use the pinned WebAuthn verifier',
        };
      }
    }
  } catch {
    return { ok: false, status: 400, error: 'Could not decode smart account constructor signers' };
  }

  let entry;
  try {
    entry = xdr.SorobanAuthorizationEntry.fromXdr(auth[0], 'base64');
  } catch {
    return { ok: false, status: 400, error: 'Invalid base64 SorobanAuthorizationEntry XDR' };
  }

  if (!extractAddressCredentials(entry.credentials)) {
    return {
      ok: false,
      status: 403,
      error: 'Refused: deploy auth entry must use Address/AddressV2 credentials',
    };
  }

  const rootFn = entry.rootInvocation?.function;
  if (
    !rootFn ||
    rootFn.type !== 'sorobanAuthorizedFunctionTypeCreateContractV2HostFn' ||
    (entry.rootInvocation.subInvocations?.length ?? 0) !== 0
  ) {
    return {
      ok: false,
      status: 403,
      error:
        'Refused: deploy auth entry must authorize only the CreateContractV2 root with no sub-invocations',
    };
  }

  const authCreateHex = xdr.encodeBytes(rootFn.createContractV2HostFn.toXdr(), 'hex');
  const opCreateHex = xdr.encodeBytes(createV2.toXdr(), 'hex');
  if (authCreateHex !== opCreateHex) {
    return {
      ok: false,
      status: 403,
      error: 'Refused: deploy auth entry does not match the CreateContractV2 operation',
    };
  }

  return {
    ok: true,
    hostFunc,
    decodedAuth: [entry],
  };
}

/**
 * Queries on-chain contract instance data for `contractAddress` and verifies
 * that it is a deployed WASM contract matching `allowedWasmHash`.
 */
export async function verifySmartAccountWasmHash({
  contractAddress,
  allowedWasmHash,
  rpcUrl,
  rpcServer,
}) {
  if (!contractAddress || typeof contractAddress !== 'string' || !StrKey.isValidContract(contractAddress)) {
    return {
      ok: false,
      status: 400,
      error: 'Invalid smart account address: expected a Stellar contract (C...) address',
    };
  }

  const server = rpcServer ?? new rpc.Server(rpcUrl);
  let instanceData;
  try {
    instanceData = await server.getContractData(
      contractAddress,
      xdr.ScVal.scvLedgerKeyContractInstance()
    );
  } catch (err) {
    const msg = String(err?.message || '').toLowerCase();
    if (msg.includes('not found') || msg.includes('404') || err?.code === 404) {
      return {
        ok: false,
        status: 404,
        error: 'Smart account contract not found on Stellar Testnet.',
      };
    }
    return {
      ok: false,
      status: 502,
      error: 'Could not verify smart account on Stellar Testnet RPC. Try again shortly.',
    };
  }

  const executable = instanceData?.val?.contractData?.val?.instance?.executable;
  if (!executable || executable.type !== 'contractExecutableWasm') {
    return {
      ok: false,
      status: 403,
      error: 'Refused: target contract is not a verified passkey smart account.',
    };
  }

  const actualHash = xdr.encodeBytes(executable.wasmHash.toBytes(), 'hex').toLowerCase();
  if (actualHash !== allowedWasmHash.toLowerCase()) {
    return {
      ok: false,
      status: 403,
      error: `Refused: contract WASM hash (${actualHash.slice(0, 12)}…) does not match the pinned passkey smart account.`,
    };
  }

  return { ok: true, wasmHash: actualHash };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isTransientRpcError(message) {
  const lower = String(message || '').toLowerCase();
  return (
    lower.includes('preflight queue full') ||
    lower.includes('-32004') ||
    lower.includes('try_again_later') ||
    lower.includes('timeout') ||
    lower.includes('503')
  );
}

function isInsufficientBalanceError(message) {
  const lower = String(message || '').toLowerCase();
  return (
    lower.includes('tx_insufficient_balance') ||
    lower.includes('txinsufficientbalance') ||
    lower.includes('insufficient balance') ||
    lower.includes('balance is not sufficient')
  );
}

async function querySacBalanceStroops(server, tokenContractId, networkPassphrase, address) {
  const tx = new TransactionBuilder(READ_SOURCE, {
    fee: BASE_FEE,
    networkPassphrase,
  })
    .addOperation(
      Operation.invokeHostFunction({
        func: xdr.HostFunction.hostFunctionTypeInvokeContract(
          new xdr.InvokeContractArgs({
            contractAddress: Address.fromString(tokenContractId).toScAddress(),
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
  if (rpc.Api.isSimulationError(sim) || !sim.result?.retval) {
    return null;
  }
  return BigInt(scValToNative(sim.result.retval));
}

async function simulateWithRetry(server, tx) {
  let simResponse;
  for (let attempt = 1; attempt <= SIMULATION_RETRIES; attempt += 1) {
    try {
      simResponse = await server.simulateTransaction(tx);
      if (rpc.Api.isSimulationError(simResponse)) {
        if (isTransientRpcError(simResponse.error) && attempt < SIMULATION_RETRIES) {
          await sleep(1000 * attempt);
          continue;
        }
        throw Object.assign(new Error(`Transaction simulation failed: ${simResponse.error}`), {
          statusCode: 400,
          errorCode: 'SIMULATION_FAILED',
        });
      }
      return simResponse;
    } catch (err) {
      if (err?.statusCode) throw err;
      if (isTransientRpcError(err?.message) && attempt < SIMULATION_RETRIES) {
        await sleep(1000 * attempt);
        continue;
      }
      throw Object.assign(new Error(err?.message || 'RPC simulation failed'), {
        statusCode: 502,
        errorCode: 'SIMULATION_FAILED',
      });
    }
  }
  return simResponse;
}

/**
 * Wraps validated `{ hostFunc, decodedAuth }` in a transaction sourced and paid by
 * the dedicated server-side sponsor keypair, simulates with retry, enforces a max
 * fee cap, detects sponsor-out-of-funds cleanly, signs, submits, and polls until
 * finalized.
 */
export async function submitSponsoredHostFunction({
  hostFunc,
  decodedAuth,
  sponsorSecret,
  rpcUrl,
  networkPassphrase,
  tokenContractId = DEFAULT_TOKEN_CONTRACT_ID,
  maxFeeStroops = DEFAULT_MAX_FEE_STROOPS,
}) {
  if (!sponsorSecret || !StrKey.isValidEd25519SecretSeed(sponsorSecret)) {
    throw Object.assign(new Error('Server missing valid SPONSOR_SECRET_KEY configuration'), {
      statusCode: 500,
      errorCode: 'SERVER_MISCONFIGURED',
    });
  }

  const sponsorKeypair = Keypair.fromSecret(sponsorSecret);
  const server = new rpc.Server(rpcUrl);

  let sourceAccount;
  try {
    sourceAccount = await server.getAccount(sponsorKeypair.publicKey());
  } catch (err) {
    const msg = String(err?.message || '').toLowerCase();
    if (msg.includes('not found') || msg.includes('404')) {
      throw Object.assign(
        new Error('The testnet fee sponsor account is not funded right now. Try again later or use Freighter.'),
        { statusCode: 503, errorCode: 'SPONSOR_OUT_OF_FUNDS' }
      );
    }
    throw Object.assign(
      new Error('Could not reach Stellar Testnet RPC. Check your connection and try again.'),
      { statusCode: 502, errorCode: 'NETWORK_ERROR' }
    );
  }

  const tx = new TransactionBuilder(sourceAccount, {
    fee: BASE_FEE,
    networkPassphrase,
  })
    .addOperation(
      Operation.invokeHostFunction({
        func: hostFunc,
        auth: decodedAuth,
      })
    )
    .setTimeout(60)
    .build();

  const simResponse = await simulateWithRetry(server, tx);
  const assembled = rpc.assembleTransaction(tx, simResponse).build();
  const totalFee = BigInt(assembled.fee);
  if (totalFee > maxFeeStroops) {
    throw Object.assign(
      new Error(`Refused: simulated fee (${totalFee} stroops) exceeds sponsor cap`),
      { statusCode: 403, errorCode: 'FEE_LIMIT_EXCEEDED' }
    );
  }

  // Check whether sponsor has enough spendable XLM before submitting so out-of-funds is unambiguous.
  const sponsorBalance = await querySacBalanceStroops(
    server,
    tokenContractId,
    networkPassphrase,
    sponsorKeypair.publicKey()
  ).catch(() => null);
  if (sponsorBalance !== null && sponsorBalance < totalFee + MIN_SPONSOR_RESERVE_STROOPS) {
    throw Object.assign(
      new Error(
        'The testnet fee sponsor is temporarily out of XLM. Try again later or switch to Freighter.'
      ),
      { statusCode: 503, errorCode: 'SPONSOR_OUT_OF_FUNDS' }
    );
  }

  assembled.sign(sponsorKeypair);

  const sendResult = await server.sendTransaction(assembled);
  if (sendResult.status === 'ERROR') {
    let errorDetail = 'Transaction submission failed';
    try {
      const code = sendResult.errorResult?.result?.type;
      if (code && isInsufficientBalanceError(code)) {
        throw Object.assign(
          new Error(
            'The testnet fee sponsor is temporarily out of XLM. Try again later or switch to Freighter.'
          ),
          { statusCode: 503, errorCode: 'SPONSOR_OUT_OF_FUNDS' }
        );
      }
      const xdrErr = sendResult.errorResult?.toXdr('base64');
      if (xdrErr) errorDetail = `Transaction submission failed: ${xdrErr}`;
    } catch (inner) {
      if (inner?.statusCode) throw inner;
    }
    throw Object.assign(new Error(errorDetail), {
      statusCode: 400,
      errorCode: 'ONCHAIN_FAILED',
    });
  }

  const txHash = sendResult.hash;
  const pollResult = await server.pollTransaction(txHash, { attempts: 15 });

  if (pollResult.status !== rpc.Api.GetTransactionStatus.SUCCESS) {
    throw Object.assign(
      new Error(`Sponsored transaction did not succeed (status: ${pollResult.status})`),
      { statusCode: 400, errorCode: 'ONCHAIN_FAILED', hash: txHash }
    );
  }

  const returnValueXdr = pollResult.returnValue
    ? pollResult.returnValue.toXdr('base64')
    : null;

  return {
    success: true,
    hash: txHash,
    status: pollResult.status,
    ledger: pollResult.ledger,
    returnValueXdr,
    feeChargedStroops: totalFee.toString(),
    sponsorPublicKey: sponsorKeypair.publicKey(),
  };
}

/**
 * Transfers `amountStroops` of testnet XLM via the native XLM SAC from the
 * server-side faucet/sponsor account to a verified passkey smart account `C...`.
 */
export async function fundSmartAccountWithXlm({
  recipientContractId,
  amountStroops,
  faucetSecret,
  tokenContractId = DEFAULT_TOKEN_CONTRACT_ID,
  rpcUrl,
  networkPassphrase,
  maxFeeStroops = DEFAULT_MAX_FEE_STROOPS,
}) {
  if (!faucetSecret || !StrKey.isValidEd25519SecretSeed(faucetSecret)) {
    throw Object.assign(
      new Error('Server missing valid FAUCET_SECRET_KEY / SPONSOR_SECRET_KEY configuration'),
      { statusCode: 500, errorCode: 'SERVER_MISCONFIGURED' }
    );
  }

  const funderKeypair = Keypair.fromSecret(faucetSecret);
  const server = new rpc.Server(rpcUrl);

  let sourceAccount;
  try {
    sourceAccount = await server.getAccount(funderKeypair.publicKey());
  } catch (err) {
    const msg = String(err?.message || '').toLowerCase();
    if (msg.includes('not found') || msg.includes('404')) {
      throw Object.assign(
        new Error('The testnet faucet account is not funded right now. Try again later.'),
        { statusCode: 503, errorCode: 'SPONSOR_OUT_OF_FUNDS' }
      );
    }
    throw Object.assign(
      new Error('Could not reach Stellar Testnet RPC. Check your connection and try again.'),
      { statusCode: 502, errorCode: 'NETWORK_ERROR' }
    );
  }

  const funderBalance = await querySacBalanceStroops(
    server,
    tokenContractId,
    networkPassphrase,
    funderKeypair.publicKey()
  ).catch(() => null);

  if (
    funderBalance !== null &&
    funderBalance < amountStroops + maxFeeStroops + MIN_SPONSOR_RESERVE_STROOPS
  ) {
    throw Object.assign(
      new Error('The testnet XLM faucet is temporarily out of funds. Try again later.'),
      { statusCode: 503, errorCode: 'SPONSOR_OUT_OF_FUNDS' }
    );
  }

  const transferFunc = xdr.HostFunction.hostFunctionTypeInvokeContract(
    new xdr.InvokeContractArgs({
      contractAddress: Address.fromString(tokenContractId).toScAddress(),
      functionName: 'transfer',
      args: [
        Address.fromString(funderKeypair.publicKey()).toScVal(),
        Address.fromString(recipientContractId).toScVal(),
        nativeToScVal(amountStroops, { type: 'i128' }),
      ],
    })
  );

  const tx = new TransactionBuilder(sourceAccount, {
    fee: BASE_FEE,
    networkPassphrase,
  })
    .addOperation(
      Operation.invokeHostFunction({
        func: transferFunc,
        auth: [],
      })
    )
    .setTimeout(60)
    .build();

  let simResponse;
  try {
    simResponse = await simulateWithRetry(server, tx);
  } catch (err) {
    if (isInsufficientBalanceError(err?.message)) {
      throw Object.assign(
        new Error('The testnet XLM faucet is temporarily out of funds. Try again later.'),
        { statusCode: 503, errorCode: 'SPONSOR_OUT_OF_FUNDS' }
      );
    }
    throw err;
  }

  const assembled = rpc.assembleTransaction(tx, simResponse).build();
  assembled.sign(funderKeypair);

  const sendResult = await server.sendTransaction(assembled);
  if (sendResult.status === 'ERROR') {
    throw Object.assign(new Error('Testnet XLM faucet transfer failed to submit'), {
      statusCode: 400,
      errorCode: 'ONCHAIN_FAILED',
    });
  }

  const txHash = sendResult.hash;
  const pollResult = await server.pollTransaction(txHash, { attempts: 15 });
  if (pollResult.status !== rpc.Api.GetTransactionStatus.SUCCESS) {
    throw Object.assign(
      new Error(`Testnet XLM faucet transfer did not succeed (status: ${pollResult.status})`),
      { statusCode: 400, errorCode: 'ONCHAIN_FAILED', hash: txHash }
    );
  }

  return {
    success: true,
    hash: txHash,
    ledger: pollResult.ledger,
    amountStroops: amountStroops.toString(),
  };
}
