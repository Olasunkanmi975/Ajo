import fs from 'node:fs';
import path from 'node:path';

import {
  EXPLORER_TX_BASE,
  ROOT_DIR,
  ensureIdentity,
  invokeContract,
} from './stellar-cli.mjs';

const TESTNET_JSON_PATH = path.join(ROOT_DIR, 'deployments', 'testnet.json');
const VALID_ACTIONS = new Set(['join', 'leave', 'contribute', 'settle', 'claim', 'withdraw']);
const VALID_MEMBERS = new Set(['demo-1', 'demo-2', 'demo-3', 'demo-4']);

function usage() {
  console.error(
    'Usage: npm run demo:member -- <join|leave|contribute|settle|claim|withdraw> <circleId> <demo-1..demo-4>'
  );
  process.exit(1);
}

async function main() {
  const [action, rawCircleId, identityName] = process.argv.slice(2);

  if (!action || !rawCircleId || !identityName) {
    usage();
  }
  if (!VALID_ACTIONS.has(action)) {
    console.error(`Unknown action "${action}". Expected one of: ${[...VALID_ACTIONS].join(', ')}`);
    usage();
  }
  const circleId = Number.parseInt(rawCircleId, 10);
  if (!Number.isInteger(circleId) || circleId <= 0) {
    console.error(`Invalid circleId "${rawCircleId}". Expected a positive integer.`);
    usage();
  }
  if (!VALID_MEMBERS.has(identityName)) {
    console.error(`Invalid member "${identityName}". Expected demo-1, demo-2, demo-3, or demo-4.`);
    usage();
  }

  if (!fs.existsSync(TESTNET_JSON_PATH)) {
    throw new Error(
      `Missing ${path.relative(ROOT_DIR, TESTNET_JSON_PATH)}. Run "npm run deploy:testnet" first.`
    );
  }
  const { contractId } = JSON.parse(fs.readFileSync(TESTNET_JSON_PATH, 'utf8'));
  const member = await ensureIdentity(identityName);

  const fnMap = {
    join: { fn: 'join', args: ['--circle_id', String(circleId), '--member', member.address] },
    leave: { fn: 'leave', args: ['--circle_id', String(circleId), '--member', member.address] },
    contribute: {
      fn: 'contribute',
      args: ['--circle_id', String(circleId), '--member', member.address],
    },
    settle: { fn: 'settle_round', args: ['--circle_id', String(circleId)] },
    claim: {
      fn: 'claim_payout',
      args: ['--circle_id', String(circleId), '--member', member.address],
    },
    withdraw: {
      fn: 'withdraw_stake',
      args: ['--circle_id', String(circleId), '--member', member.address],
    },
  };

  const { fn, args } = fnMap[action];
  console.log(`Calling ${fn} on circle #${circleId} as ${member.name} (${member.address})...`);
  const res = invokeContract({
    contractId,
    source: member.name,
    fn,
    args,
  });

  console.log(`Result:   ${res.stdout || 'ok'}`);
  if (res.txHash) {
    console.log(`Tx Hash:  ${res.txHash}`);
    console.log(`Explorer: ${EXPLORER_TX_BASE}${res.txHash}`);
  }
}

main().catch((err) => {
  console.error(`\ndemo:member failed: ${err.message}`);
  process.exit(1);
});
