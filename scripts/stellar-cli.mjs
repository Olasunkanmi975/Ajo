import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const ROOT_DIR = path.resolve(__dirname, '..');
export const NETWORK = 'testnet';
export const RPC_URL = 'https://soroban-testnet.stellar.org';
export const HORIZON_URL = 'https://horizon-testnet.stellar.org';
export const NETWORK_PASSPHRASE = 'Test SDF Network ; September 2015';
export const EXPLORER_TX_BASE = 'https://stellar.expert/explorer/testnet/tx/';

/**
 * Extract all 64-hex transaction hashes logged by stellar-cli on stderr/stdout.
 */
export function extractTxHashes(text) {
  const hashes = [];
  const patterns = [
    /Signing transaction:\s*([0-9a-f]{64})/gi,
    /Transaction hash:\s*([0-9a-f]{64})/gi,
    /\/tx\/([0-9a-f]{64})/gi,
  ];
  for (const re of patterns) {
    for (const match of text.matchAll(re)) {
      const hash = match[1].toLowerCase();
      if (!hashes.includes(hash)) {
        hashes.push(hash);
      }
    }
  }
  return hashes;
}

const TRANSIENT_PATTERNS = [
  /preflight queue full/i,
  /retry later/i,
  /ServerError\(-32004\)/i,
  /too many requests/i,
  /\b429\b/,
  /\b50[234]\b/,
  /timed out/i,
  /connection reset/i,
  /temporarily unavailable/i,
];

function isTransientPreSubmitError(stderr, isReadOnly) {
  const matchesTransient = TRANSIENT_PATTERNS.some((re) => re.test(stderr));
  if (!matchesTransient) return false;
  if (isReadOnly) return true;
  // Safe to retry mutations only when no transaction was signed/submitted yet.
  return !/Signing transaction:/i.test(stderr);
}

/**
 * Run the Stellar CLI directly (no shell) so argument quoting is identical
 * across Windows, macOS, and Linux. Retries transient pre-submission RPC errors
 * (such as "preflight queue full") with backoff.
 */
export function runStellar(
  args,
  { allowFailure = false, cwd = ROOT_DIR, maxRetries = 5, isReadOnly = false } = {}
) {
  const attempts = allowFailure ? 1 : maxRetries;

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const res = spawnSync('stellar', args, {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    if (res.error) {
      throw new Error(`Failed to spawn "stellar": ${res.error.message}`);
    }

    const stdout = (res.stdout || '').trim();
    const stderr = (res.stderr || '').trim();
    const txHashes = extractTxHashes(`${stderr}\n${stdout}`);
    const txHash = txHashes.length > 0 ? txHashes[txHashes.length - 1] : null;

    if (res.status === 0 || allowFailure) {
      return {
        status: res.status ?? 0,
        stdout,
        stderr,
        txHash,
        txHashes,
      };
    }

    if (attempt < attempts && isTransientPreSubmitError(stderr, isReadOnly)) {
      const delayMs = Math.min(2000 * attempt, 10000);
      console.log(
        `   [RETRY ${attempt}/${attempts - 1}] Transient Testnet RPC error; retrying in ${delayMs / 1000}s...`
      );
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, delayMs);
      continue;
    }

    throw new Error(
      `stellar ${args.join(' ')} failed (exit ${res.status}):\n${stderr || stdout}`
    );
  }
}

/**
 * Check whether an account exists on Stellar Testnet via Horizon.
 */
async function accountExistsOnTestnet(address) {
  const res = await fetch(`${HORIZON_URL}/accounts/${address}`);
  if (res.status === 200) {
    return true;
  }
  if (res.status === 404) {
    return false;
  }
  throw new Error(`Unexpected Horizon response (${res.status}) for ${address}`);
}

/**
 * Ensure a Stellar CLI identity exists in the CLI's own key store (never in the repo)
 * and is funded on testnet via Friendbot. Safe to call repeatedly.
 */
export async function ensureIdentity(name) {
  const existing = runStellar(['keys', 'public-key', name], { allowFailure: true });
  let address;

  if (existing.status === 0 && /^G[A-Z2-7]{55}$/.test(existing.stdout)) {
    address = existing.stdout;
    const exists = await accountExistsOnTestnet(address);
    if (!exists) {
      console.log(`Funding existing identity "${name}" (${address}) via Friendbot...`);
      runStellar(['keys', 'fund', name, '--network', NETWORK]);
    } else {
      console.log(`Reusing funded identity "${name}" (${address})`);
    }
  } else {
    console.log(`Generating and funding identity "${name}" in Stellar CLI key store...`);
    runStellar(['keys', 'generate', name, '--network', NETWORK, '--fund']);
    address = runStellar(['keys', 'public-key', name]).stdout;
    console.log(`Created "${name}" (${address})`);
  }

  return { name, address };
}

/**
 * Query Testnet RPC for the live StateArchival maxEntryTtl setting and return
 * the maximum valid --ledgers-to-extend value (maxEntryTtl - 1).
 */
export async function getMaxLedgersToExtend() {
  const fallback = 3_110_399;
  try {
    // LedgerKey::ConfigSetting(ConfigSettingId::StateArchival = 10)
    const res = await fetch(RPC_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'getLedgerEntries',
        params: { keys: ['AAAACAAAAAo='] },
      }),
    });
    const json = await res.json();
    const xdrBase64 = json?.result?.entries?.[0]?.xdr;
    if (!xdrBase64) return fallback;
    const buf = Buffer.from(xdrBase64, 'base64');
    const maxEntryTtl = buf.readUInt32BE(8);
    if (maxEntryTtl > 1000) {
      return maxEntryTtl - 1;
    }
  } catch {
    // Fall back to known Protocol 30 Testnet maxEntryTtl - 1.
  }
  return fallback;
}

/**
 * Return the latest closed ledger timestamp (unix seconds) from Stellar Testnet.
 */
export async function getLatestLedgerTimestamp() {
  const res = await fetch(`${HORIZON_URL}/ledgers?order=desc&limit=1`);
  if (!res.ok) {
    throw new Error(`Horizon latest ledger query failed: ${res.status}`);
  }
  const json = await res.json();
  const record = json?._embedded?.records?.[0];
  if (!record?.closed_at) {
    throw new Error('Missing closed_at in Horizon ledger response');
  }
  return Math.floor(Date.parse(record.closed_at) / 1000);
}

/**
 * Sleep for `ms` milliseconds.
 */
export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Parse JSON output returned by `stellar contract invoke`.
 */
export function parseContractJson(stdout) {
  const lines = stdout
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const lastLine = lines[lines.length - 1];
  return JSON.parse(lastLine);
}

/**
 * Invoke a Soroban contract function using Stellar CLI.
 */
export function invokeContract({
  contractId,
  source,
  fn,
  args = [],
  send = 'default',
}) {
  const cliArgs = [
    'contract',
    'invoke',
    '--id',
    contractId,
    '--source-account',
    source,
    '--network',
    NETWORK,
    '--send',
    send,
    '--',
    fn,
    ...args,
  ];
  const res = runStellar(cliArgs, { isReadOnly: send === 'no' });
  return {
    ...res,
    value: res.stdout ? parseContractJson(res.stdout) : null,
  };
}
