import {
  SlidingWindowLimiter,
  getClientIp,
  getServerConfig,
  parseJsonBody,
  submitSponsoredHostFunction,
  validateAjoSponsorPayload,
} from './_lib/sponsor-core.js';

const RATE_LIMIT_MAX = Number(process.env.SPONSOR_RATE_LIMIT_MAX || 20);
const RATE_LIMIT_WINDOW_MS = Number(process.env.SPONSOR_RATE_LIMIT_WINDOW_MS || 10 * 60 * 1000);

// Stricter limit for create_circle: 3 per address per hour.
const CREATE_CIRCLE_LIMIT_MAX = Number(process.env.CREATE_CIRCLE_RATE_LIMIT_MAX || 3);
const CREATE_CIRCLE_LIMIT_WINDOW_MS = Number(
  process.env.CREATE_CIRCLE_RATE_LIMIT_WINDOW_MS || 60 * 60 * 1000
);

const addressLimiter = new SlidingWindowLimiter(RATE_LIMIT_MAX, RATE_LIMIT_WINDOW_MS);
const createCircleLimiter = new SlidingWindowLimiter(
  CREATE_CIRCLE_LIMIT_MAX,
  CREATE_CIRCLE_LIMIT_WINDOW_MS
);
const ipLimiter = new SlidingWindowLimiter(RATE_LIMIT_MAX * 2, RATE_LIMIT_WINDOW_MS);

function sendJson(res, status, payload, extraHeaders = {}) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');
  for (const [k, v] of Object.entries(extraHeaders)) {
    res.setHeader(k, v);
  }
  res.end(JSON.stringify(payload));
}

export function createSponsorHandler(options = {}) {
  const addrLimit =
    options.addressLimiter ?? new SlidingWindowLimiter(RATE_LIMIT_MAX, RATE_LIMIT_WINDOW_MS);
  const createLimit =
    options.createCircleLimiter ??
    new SlidingWindowLimiter(CREATE_CIRCLE_LIMIT_MAX, CREATE_CIRCLE_LIMIT_WINDOW_MS);
  const ipLimit =
    options.ipLimiter ?? new SlidingWindowLimiter(RATE_LIMIT_MAX * 2, RATE_LIMIT_WINDOW_MS);
  const submitFn = options.submitSponsoredHostFunction ?? submitSponsoredHostFunction;

  return async function sponsorHandler(req, res) {
    if (req.method === 'OPTIONS') {
      res.statusCode = 204;
      res.end();
      return;
    }
    if (req.method !== 'POST') {
      return sendJson(res, 405, { success: false, error: 'Method not allowed; use POST' });
    }

    const cfg = getServerConfig(options.env ?? process.env);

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

    const validation = validateAjoSponsorPayload(body, cfg.ajoContractId, cfg.tokenContractId);
    if (!validation.ok) {
      return sendJson(res, validation.status, {
        success: false,
        error: validation.error,
        errorCode: validation.status === 403 ? 'UNAUTHORIZED' : 'INVALID_XDR',
      });
    }

    const clientIp = getClientIp(req);

    // Stricter create_circle limit: 3 per address per hour.
    if (validation.fnName === 'create_circle' && validation.memberAddress) {
      const createCheck = createLimit.check(validation.memberAddress);
      if (!createCheck.allowed) {
        return sendJson(
          res,
          429,
          {
            success: false,
            error: `Circle creation rate limit reached (max ${createLimit.maxRequests} per hour). Try again in ${createCheck.retryAfterSec}s.`,
            errorCode: 'RATE_LIMITED',
            retryAfterSec: createCheck.retryAfterSec,
          },
          { 'Retry-After': String(createCheck.retryAfterSec) }
        );
      }
    }

    // Standard per-address limit for authenticated calls (and per-IP fallback for settle_round).
    if (validation.memberAddress) {
      const addrCheck = addrLimit.check(validation.memberAddress);
      if (!addrCheck.allowed) {
        return sendJson(
          res,
          429,
          {
            success: false,
            error: `Rate limit exceeded for this account. Try again in ${addrCheck.retryAfterSec}s.`,
            errorCode: 'RATE_LIMITED',
            retryAfterSec: addrCheck.retryAfterSec,
          },
          { 'Retry-After': String(addrCheck.retryAfterSec) }
        );
      }
    }

    const ipCheck = ipLimit.check(clientIp);
    if (!ipCheck.allowed) {
      return sendJson(
        res,
        429,
        {
          success: false,
          error: `Too many requests from this network. Try again in ${ipCheck.retryAfterSec}s.`,
          errorCode: 'RATE_LIMITED',
          retryAfterSec: ipCheck.retryAfterSec,
        },
        { 'Retry-After': String(ipCheck.retryAfterSec) }
      );
    }

    try {
      const result = await submitFn({
        hostFunc: validation.hostFunc,
        decodedAuth: validation.decodedAuth,
        sponsorSecret: cfg.sponsorSecret,
        rpcUrl: cfg.rpcUrl,
        networkPassphrase: cfg.networkPassphrase,
        tokenContractId: cfg.tokenContractId,
        maxFeeStroops: cfg.maxFeeStroops,
      });

      return sendJson(res, 200, {
        success: true,
        hash: result.hash,
        status: result.status,
        ledger: result.ledger,
        returnValueXdr: result.returnValueXdr ?? null,
        function: validation.fnName,
        member: validation.memberAddress,
      });
    } catch (err) {
      const status = err?.statusCode || 500;
      return sendJson(res, status, {
        success: false,
        error: err?.message || 'Sponsored transaction failed',
        errorCode: err?.errorCode || 'ONCHAIN_FAILED',
        ...(err?.hash ? { hash: err.hash } : {}),
      });
    }
  };
}

export default createSponsorHandler({
  addressLimiter,
  createCircleLimiter,
  ipLimiter,
});
