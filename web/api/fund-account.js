import { StrKey } from '@stellar/stellar-sdk';
import {
  SlidingWindowLimiter,
  fundSmartAccountWithXlm,
  getClientIp,
  getServerConfig,
  parseJsonBody,
  verifySmartAccountWasmHash,
} from './_lib/sponsor-core.js';

const FUND_IP_DAILY_MAX = Number(process.env.FUND_RATE_LIMIT_MAX_PER_IP_DAY || 5);
const DAY_MS = 24 * 60 * 60 * 1000;

const sharedIpDailyLimiter = new SlidingWindowLimiter(FUND_IP_DAILY_MAX, DAY_MS);
const sharedFundedAddresses = new Set();
const sharedInFlightAddresses = new Set();

function sendJson(res, status, payload, extraHeaders = {}) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');
  for (const [k, v] of Object.entries(extraHeaders)) {
    res.setHeader(k, v);
  }
  res.end(JSON.stringify(payload));
}

export function createFundAccountHandler(options = {}) {
  const ipDailyLimiter =
    options.ipDailyLimiter ?? new SlidingWindowLimiter(FUND_IP_DAILY_MAX, DAY_MS);
  const fundedAddresses = options.fundedAddresses ?? new Set();
  const inFlightAddresses = options.inFlightAddresses ?? new Set();
  const verifyWasmFn = options.verifySmartAccountWasmHash ?? verifySmartAccountWasmHash;
  const fundFn = options.fundSmartAccountWithXlm ?? fundSmartAccountWithXlm;

  return async function fundAccountHandler(req, res) {
    if (req.method === 'OPTIONS') {
      res.statusCode = 204;
      res.end();
      return;
    }
    if (req.method !== 'POST') {
      return sendJson(res, 405, { success: false, error: 'Method not allowed; use POST' });
    }

    const cfg = getServerConfig(options.env ?? process.env);

    // Fail fast if FAUCET_SECRET_KEY is missing or invalid (never fall back to SPONSOR_SECRET_KEY).
    if (!cfg.faucetSecret || !StrKey.isValidEd25519SecretSeed(cfg.faucetSecret)) {
      console.error(
        '[fund-account] FAUCET_SECRET_KEY is missing or not a valid Stellar Ed25519 secret seed'
      );
      return sendJson(res, 500, {
        success: false,
        error: 'Server misconfigured: FAUCET_SECRET_KEY is missing or invalid.',
        errorCode: 'SERVER_MISCONFIGURED',
      });
    }

    let body;
    try {
      body = await parseJsonBody(req);
    } catch (err) {
      return sendJson(res, 400, {
        success: false,
        error: err?.message || 'Invalid JSON body',
        errorCode: 'INVALID_PARAMS',
      });
    }

    const address = typeof body?.address === 'string' ? body.address.trim() : '';
    if (!address || !StrKey.isValidContract(address)) {
      return sendJson(res, 400, {
        success: false,
        error: 'Expected a valid Stellar smart account contract (C...) address.',
        errorCode: 'INVALID_PARAMS',
      });
    }

    if (fundedAddresses.has(address)) {
      return sendJson(res, 429, {
        success: false,
        error: 'This passkey smart account has already received test XLM.',
        errorCode: 'ALREADY_FUNDED',
      });
    }

    if (inFlightAddresses.has(address)) {
      return sendJson(
        res,
        429,
        {
          success: false,
          error: 'A test XLM transfer for this account is already in progress. Wait a few seconds.',
          errorCode: 'RATE_LIMITED',
          retryAfterSec: 15,
        },
        { 'Retry-After': '15' }
      );
    }

    // Verify on-chain that the target contract runs the pinned OpenZeppelin smart-account WASM.
    const verify = await verifyWasmFn({
      contractAddress: address,
      allowedWasmHash: cfg.smartAccountWasmHash,
      rpcUrl: cfg.rpcUrl,
    });
    if (!verify.ok) {
      return sendJson(res, verify.status, {
        success: false,
        error: verify.error,
        errorCode: verify.status === 403 ? 'UNAUTHORIZED' : 'INVALID_ACCOUNT',
      });
    }

    // Peek per-IP daily cap before transfer; record the slot ONLY after a successful transfer.
    const clientIp = getClientIp(req);
    const ipCheck = ipDailyLimiter.peek(clientIp);
    if (!ipCheck.allowed) {
      return sendJson(
        res,
        429,
        {
          success: false,
          error: `Daily testnet faucet limit reached for this network. Try again in ${ipCheck.retryAfterSec}s.`,
          errorCode: 'RATE_LIMITED',
          retryAfterSec: ipCheck.retryAfterSec,
        },
        { 'Retry-After': String(ipCheck.retryAfterSec) }
      );
    }

    inFlightAddresses.add(address);
    try {
      const result = await fundFn({
        recipientContractId: address,
        amountStroops: cfg.fundAmountStroops,
        faucetSecret: cfg.faucetSecret,
        tokenContractId: cfg.tokenContractId,
        rpcUrl: cfg.rpcUrl,
        networkPassphrase: cfg.networkPassphrase,
        maxFeeStroops: cfg.maxFeeStroops,
      });

      fundedAddresses.add(address);
      ipDailyLimiter.record(clientIp);

      return sendJson(res, 200, {
        success: true,
        hash: result.hash,
        ledger: result.ledger,
        amountXlm: cfg.fundAmountXlm,
        amountStroops: result.amountStroops,
      });
    } catch (err) {
      const status = err?.statusCode || 500;
      return sendJson(res, status, {
        success: false,
        error: err?.message || 'Testnet faucet transfer failed',
        errorCode: err?.errorCode || 'ONCHAIN_FAILED',
        ...(err?.hash ? { hash: err.hash } : {}),
      });
    } finally {
      inFlightAddresses.delete(address);
    }
  };
}

export default createFundAccountHandler({
  ipDailyLimiter: sharedIpDailyLimiter,
  fundedAddresses: sharedFundedAddresses,
  inFlightAddresses: sharedInFlightAddresses,
});
