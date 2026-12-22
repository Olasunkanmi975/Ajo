import {
  Address,
  BASE_FEE,
  Keypair,
  Operation,
  StrKey,
  TransactionBuilder,
  rpc,
  scValToNative,
  xdr,
} from '@stellar/stellar-sdk';

export const DEFAULT_RPC_URL = 'https://soroban-testnet.stellar.org';
export const DEFAULT_NETWORK_PASSPHRASE = 'Test SDF Network ; September 2015';
export const DEFAULT_SMART_ACCOUNT_WASM_HASH =
  'c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1';
export const DEFAULT_WEBAUTHN_VERIFIER_ADDRESS =
  'CC7EKIHQP3TN4CARQDND6CEOY2UXLWWC2X5GHTD5NLAT7BG5GPZIOM3F';

export const ALLOWED_AJO_FUNCTIONS = new Set([
  'join',
  'contribute',
  'claim_payout',
  'withdraw_stake',
]);

const DEFAULT_MAX_FEE_STROOPS = 5_000_000n; // 0.5 XLM safety cap per sponsored tx
const SIMULATION_RETRIES = 4;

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

    // Opportunistic cleanup so the map cannot grow unboundedly.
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
  const ajoContractId = (env.AJO_CONTRACT_ID || env.VITE_AJO_CONTRACT_ID || '').trim();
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

  return {
    sponsorSecret,
    ajoContractId,
    rpcUrl,
    networkPassphrase,
    smartAccountWasmHash,
    webauthnVerifierAddress,
    maxFeeStroops,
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

/**
 * Strictly validates that `{ func, auth }` invokes ONLY one of the four allowed
 * Ajo contract functions (`join`, `contribute`, `claim_payout`, `withdraw_stake`)
 * on the configured Ajo contract ID, with Address-based auth belonging exclusively
 * to the invoking member (never SourceAccount auth).
 */
export function validateAjoSponsorPayload({ func, auth }, allowedContractId) {
  if (!allowedContractId || !StrKey.isValidContract(allowedContractId)) {
    return { ok: false, status: 500, error: 'Server missing valid AJO_CONTRACT_ID configuration' };
  }
  if (typeof func !== 'string' || !func.trim()) {
    return { ok: false, status: 400, error: 'Missing base64 HostFunction in "func"' };
  }
  if (!Array.isArray(auth) || auth.length === 0 || auth.length > 2) {
    return {
      ok: false,
      status: 400,
      error: 'Expected "auth" to be an array with 1-2 base64 SorobanAuthorizationEntry items',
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
      error: `Refused function "${fnName}": sponsor only allows join, contribute, claim_payout, and withdraw_stake`,
    };
  }

  // All 4 allowed Ajo functions take `(circle_id: u64, member: Address)`.
  const args = invokeArgs.args || [];
  if (args.length !== 2 || args[0].type !== 'scvU64' || args[1].type !== 'scvAddress') {
    return {
      ok: false,
      status: 400,
      error: `Invalid arguments for "${fnName}": expected (circle_id: u64, member: Address)`,
    };
  }

  const memberAddress = Address.fromScVal(args[1]).toString();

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

    let addressCreds;
    if (entry.credentials.type === 'sorobanCredentialsAddress') {
      addressCreds = entry.credentials.address;
    } else if (entry.credentials.type === 'sorobanCredentialsAddressV2') {
      addressCreds = entry.credentials.addressV2;
    } else {
      return {
        ok: false,
        status: 403,
        error: `Refused auth credential type "${entry.credentials.type}": only Address/AddressV2 credentials are allowed`,
      };
    }

    const authAddr = Address.fromScAddress(addressCreds.address).toString();
    if (authAddr !== memberAddress) {
      return {
        ok: false,
        status: 403,
        error: `Auth entry signer ${authAddr} does not match member argument ${memberAddress}`,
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
    memberAddress,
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

  // Verify constructor signers only reference the pinned WebAuthn verifier contract.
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
      if (!Array.isArray(signer) || signer[0] !== 'External' || signer[1] !== allowedWebauthnVerifier) {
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

  if (
    entry.credentials.type !== 'sorobanCredentialsAddress' &&
    entry.credentials.type !== 'sorobanCredentialsAddressV2'
  ) {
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
      error: 'Refused: deploy auth entry must authorize only the CreateContractV2 root with no sub-invocations',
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

/**
 * Wraps validated `{ hostFunc, decodedAuth }` in a transaction sourced and paid by
 * the dedicated server-side sponsor keypair, simulates with retry, enforces a max
 * fee cap, signs with the sponsor keypair, submits to Soroban RPC, and polls until
 * finalized.
 */
export async function submitSponsoredHostFunction({
  hostFunc,
  decodedAuth,
  sponsorSecret,
  rpcUrl,
  networkPassphrase,
  maxFeeStroops = DEFAULT_MAX_FEE_STROOPS,
}) {
  if (!sponsorSecret || !StrKey.isValidEd25519SecretSeed(sponsorSecret)) {
    throw Object.assign(new Error('Server missing valid SPONSOR_SECRET_KEY configuration'), {
      statusCode: 500,
    });
  }

  const sponsorKeypair = Keypair.fromSecret(sponsorSecret);
  const server = new rpc.Server(rpcUrl);

  const sourceAccount = await server.getAccount(sponsorKeypair.publicKey());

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
      break;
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

  const assembled = rpc.assembleTransaction(tx, simResponse).build();
  const totalFee = BigInt(assembled.fee);
  if (totalFee > maxFeeStroops) {
    throw Object.assign(
      new Error(`Refused: simulated fee (${totalFee} stroops) exceeds sponsor cap`),
      { statusCode: 403, errorCode: 'FEE_LIMIT_EXCEEDED' }
    );
  }

  assembled.sign(sponsorKeypair);

  const sendResult = await server.sendTransaction(assembled);
  if (sendResult.status === 'ERROR') {
    const xdrErr = sendResult.errorResult?.toXdr('base64');
    throw Object.assign(
      new Error(xdrErr ? `Transaction submission failed: ${xdrErr}` : 'Transaction submission failed'),
      { statusCode: 400, errorCode: 'ONCHAIN_FAILED' }
    );
  }

  const txHash = sendResult.hash;
  const pollResult = await server.pollTransaction(txHash, { attempts: 15 });

  if (pollResult.status !== rpc.Api.GetTransactionStatus.SUCCESS) {
    throw Object.assign(
      new Error(`Sponsored transaction did not succeed (status: ${pollResult.status})`),
      { statusCode: 400, errorCode: 'ONCHAIN_FAILED', hash: txHash }
    );
  }

  return {
    success: true,
    hash: txHash,
    status: pollResult.status,
    ledger: pollResult.ledger,
    feeChargedStroops: totalFee.toString(),
    sponsorPublicKey: sponsorKeypair.publicKey(),
  };
}
