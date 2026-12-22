import {
  SlidingWindowLimiter,
  getClientIp,
  getServerConfig,
  parseJsonBody,
  submitSponsoredHostFunction,
  validateSmartAccountDeployPayload,
} from './_lib/sponsor-core.js';

const DEPLOY_RATE_LIMIT_MAX = Number(process.env.DEPLOY_RATE_LIMIT_MAX || 6);
const DEPLOY_RATE_LIMIT_WINDOW_MS = Number(
  process.env.DEPLOY_RATE_LIMIT_WINDOW_MS || 60 * 60 * 1000
);

const deployIpLimiter = new SlidingWindowLimiter(
  DEPLOY_RATE_LIMIT_MAX,
  DEPLOY_RATE_LIMIT_WINDOW_MS
);

function sendJson(res, status, payload, extraHeaders = {}) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');
  for (const [k, v] of Object.entries(extraHeaders)) {
    res.setHeader(k, v);
  }
  res.end(JSON.stringify(payload));
}

export function createDeployAccountHandler(options = {}) {
  const ipLimit =
    options.ipLimiter ??
    new SlidingWindowLimiter(DEPLOY_RATE_LIMIT_MAX, DEPLOY_RATE_LIMIT_WINDOW_MS);
  const submitFn = options.submitSponsoredHostFunction ?? submitSponsoredHostFunction;

  return async function deployAccountHandler(req, res) {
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

    const validation = validateSmartAccountDeployPayload(body, {
      allowedWasmHash: cfg.smartAccountWasmHash,
      allowedWebauthnVerifier: cfg.webauthnVerifierAddress,
    });

    if (!validation.ok) {
      return sendJson(res, validation.status, {
        success: false,
        error: validation.error,
        errorCode: validation.status === 403 ? 'UNAUTHORIZED' : 'INVALID_XDR',
      });
    }

    const ipCheck = ipLimit.check(getClientIp(req));
    if (!ipCheck.allowed) {
      return sendJson(
        res,
        429,
        {
          success: false,
          error: `Smart account creation rate limit exceeded. Try again in ${ipCheck.retryAfterSec}s.`,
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
      });
    } catch (err) {
      const status = err?.statusCode || 500;
      return sendJson(res, status, {
        success: false,
        error: err?.message || 'Smart account deployment failed',
        errorCode: err?.errorCode || 'ONCHAIN_FAILED',
        ...(err?.hash ? { hash: err.hash } : {}),
      });
    }
  };
}

export default createDeployAccountHandler({
  ipLimiter: deployIpLimiter,
});
