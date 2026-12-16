import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import {
  EXPLORER_TX_BASE,
  NETWORK,
  NETWORK_PASSPHRASE,
  ROOT_DIR,
  RPC_URL,
  ensureIdentity,
  getMaxLedgersToExtend,
  runStellar,
} from './stellar-cli.mjs';

const WASM_PATH = path.join(ROOT_DIR, 'target', 'wasm32v1-none', 'release', 'ajo.wasm');
const DEPLOYMENTS_DIR = path.join(ROOT_DIR, 'deployments');
const TESTNET_JSON_PATH = path.join(DEPLOYMENTS_DIR, 'testnet.json');
const WEB_DIR = path.join(ROOT_DIR, 'web');
const WEB_ENV_PATH = path.join(WEB_DIR, '.env');

async function main() {
  console.log('=== Ajo Testnet Deployment ===\n');

  // 1. Build the Soroban contract.
  console.log('1. Building Soroban contract (stellar contract build)...');
  const buildRes = runStellar(['contract', 'build']);
  if (!fs.existsSync(WASM_PATH)) {
    throw new Error(`Expected built Wasm at ${WASM_PATH} but file was not found.`);
  }
  const wasmBytes = fs.readFileSync(WASM_PATH);
  const wasmHash = crypto.createHash('sha256').update(wasmBytes).digest('hex');
  console.log(`   Built: ${path.relative(ROOT_DIR, WASM_PATH)} (${wasmBytes.length} bytes)`);
  console.log(`   Wasm hash: ${wasmHash}`);
  if (buildRes.stderr && buildRes.stderr.includes('Build Complete')) {
    console.log('   Build Complete.');
  }

  // 2. Ensure deployer identity exists and is funded in the CLI key store.
  console.log('\n2. Preparing deployer identity...');
  const deployer = await ensureIdentity('deployer');

  // 3. Deploy the contract to Testnet.
  console.log('\n3. Deploying contract to Stellar Testnet...');
  const deployRes = runStellar([
    'contract',
    'deploy',
    '--wasm',
    WASM_PATH,
    '--source-account',
    deployer.name,
    '--network',
    NETWORK,
  ]);
  const contractId = deployRes.stdout.split(/\r?\n/).pop().trim();
  if (!/^C[A-Z2-7]{55}$/.test(contractId)) {
    throw new Error(`Unexpected contract ID output: "${deployRes.stdout}"`);
  }
  const deployTxHash = deployRes.txHash;
  console.log(`   Contract ID:    ${contractId}`);
  console.log(`   Deploy Tx Hash: ${deployTxHash}`);
  if (deployTxHash) {
    console.log(`   Explorer:       ${EXPLORER_TX_BASE}${deployTxHash}`);
  }

  // 4. Extend TTL of contract instance and wasm code to the maximum allowed.
  console.log('\n4. Extending contract instance and Wasm TTL to maximum allowed...');
  const maxLedgers = await getMaxLedgersToExtend();
  console.log(`   Max ledgers-to-extend: ${maxLedgers}`);

  const instanceExtend = runStellar([
    'contract',
    'extend',
    '--contract-id',
    contractId,
    '--ledgers-to-extend',
    String(maxLedgers),
    '--source-account',
    deployer.name,
    '--network',
    NETWORK,
  ]);
  console.log(`   Instance TTL extended (tx: ${instanceExtend.txHash ?? 'n/a'})`);

  const wasmExtend = runStellar([
    'contract',
    'extend',
    '--wasm-hash',
    wasmHash,
    '--ledgers-to-extend',
    String(maxLedgers),
    '--source-account',
    deployer.name,
    '--network',
    NETWORK,
  ]);
  console.log(`   Wasm TTL extended     (tx: ${wasmExtend.txHash ?? 'n/a'})`);

  // 5. Resolve native XLM Stellar Asset Contract ID.
  console.log('\n5. Resolving native XLM Stellar Asset Contract ID...');
  const tokenRes = runStellar([
    'contract',
    'id',
    'asset',
    '--asset',
    'native',
    '--network',
    NETWORK,
  ]);
  const tokenContractId = tokenRes.stdout.split(/\r?\n/).pop().trim();
  if (!/^C[A-Z2-7]{55}$/.test(tokenContractId)) {
    throw new Error(`Unexpected token contract ID: "${tokenRes.stdout}"`);
  }
  console.log(`   Native XLM SAC ID: ${tokenContractId}`);

  // 6. Write public deployment metadata to deployments/testnet.json.
  fs.mkdirSync(DEPLOYMENTS_DIR, { recursive: true });
  const deployment = {
    network: NETWORK,
    networkPassphrase: NETWORK_PASSPHRASE,
    rpcUrl: RPC_URL,
    contractId,
    wasmHash,
    tokenContractId,
    deployTxHash,
    instanceTtlExtendTxHash: instanceExtend.txHash,
    wasmTtlExtendTxHash: wasmExtend.txHash,
    maxLedgersToExtend: maxLedgers,
    deployedAt: new Date().toISOString(),
  };
  fs.writeFileSync(TESTNET_JSON_PATH, `${JSON.stringify(deployment, null, 2)}\n`, 'utf8');
  console.log(`\n6. Wrote ${path.relative(ROOT_DIR, TESTNET_JSON_PATH)}`);

  // 7. Write web/.env (git-ignored) while keeping .env.example as template.
  fs.mkdirSync(WEB_DIR, { recursive: true });
  const webEnvContent = [
    `VITE_STELLAR_NETWORK=${NETWORK}`,
    `VITE_STELLAR_RPC_URL=${RPC_URL}`,
    `VITE_STELLAR_NETWORK_PASSPHRASE="${NETWORK_PASSPHRASE}"`,
    `VITE_AJO_CONTRACT_ID=${contractId}`,
    `VITE_AJO_TOKEN_ID=${tokenContractId}`,
    '',
  ].join('\n');
  fs.writeFileSync(WEB_ENV_PATH, webEnvContent, 'utf8');
  console.log(`7. Wrote ${path.relative(ROOT_DIR, WEB_ENV_PATH)} (git-ignored)`);

  console.log('\n=== Deployment Complete ===');
}

main().catch((err) => {
  console.error(`\nDeployment failed: ${err.message}`);
  process.exit(1);
});
