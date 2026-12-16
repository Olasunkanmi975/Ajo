import fs from 'node:fs';
import path from 'node:path';

import {
  EXPLORER_TX_BASE,
  NETWORK,
  ROOT_DIR,
  ensureIdentity,
  getLatestLedgerTimestamp,
  invokeContract,
  sleep,
} from './stellar-cli.mjs';

const TESTNET_JSON_PATH = path.join(ROOT_DIR, 'deployments', 'testnet.json');
const DEMO_JSON_PATH = path.join(ROOT_DIR, 'deployments', 'testnet-demo-run.json');
const DEMO_MD_PATH = path.join(ROOT_DIR, 'docs', 'DEMO_RUN.md');
const WEB_ENV_PATH = path.join(ROOT_DIR, 'web', '.env');

function upsertEnvVar(filePath, key, value) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const existing = fs.existsSync(filePath) ? fs.readFileSync(filePath, 'utf8') : '';
  const lines = existing ? existing.split(/\r?\n/) : [];
  const prefix = `${key}=`;
  let replaced = false;
  const next = lines.map((line) => {
    if (line.startsWith(prefix)) {
      replaced = true;
      return `${prefix}${value}`;
    }
    return line;
  });
  if (!replaced) {
    if (next.length > 0 && next[next.length - 1] !== '') {
      next.push(`${prefix}${value}`);
    } else if (next.length > 0) {
      next[next.length - 1] = `${prefix}${value}`;
    } else {
      next.push(`${prefix}${value}`);
    }
  }
  const output = `${next.filter((l, i, arr) => i < arr.length - 1 || l !== '').join('\n')}\n`;
  fs.writeFileSync(filePath, output, 'utf8');
}

const CONTRIBUTION_STROOPS = 100_000_000n; // 10 XLM (7 decimals)
const STAKE_STROOPS = 300_000_000n; // 30 XLM = exact min for 4 members
const MAX_MEMBERS = 4;
const SKIP_ROUND = 1;
const SKIP_MEMBER_NAME = 'demo-3';

function parsePositiveInt(raw, name) {
  const n = Number.parseInt(String(raw), 10);
  if (!Number.isInteger(n) || n <= 0) {
    throw new Error(`Invalid ${name}: "${raw}". Expected a positive integer.`);
  }
  return n;
}

function parseArgs(argv) {
  let periodSecs = process.env.DEMO_PERIOD_SECS
    ? parsePositiveInt(process.env.DEMO_PERIOD_SECS, 'DEMO_PERIOD_SECS')
    : 30;
  let graceSecs = process.env.DEMO_GRACE_SECS
    ? parsePositiveInt(process.env.DEMO_GRACE_SECS, 'DEMO_GRACE_SECS')
    : 20;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg.startsWith('--period=')) {
      periodSecs = parsePositiveInt(arg.slice('--period='.length), '--period');
    } else if (arg === '--period' && argv[i + 1]) {
      periodSecs = parsePositiveInt(argv[++i], '--period');
    } else if (arg.startsWith('--grace=')) {
      graceSecs = parsePositiveInt(arg.slice('--grace='.length), '--grace');
    } else if (arg === '--grace' && argv[i + 1]) {
      graceSecs = parsePositiveInt(argv[++i], '--grace');
    }
  }

  return { periodSecs, graceSecs };
}

function formatXlm(stroops) {
  const v = BigInt(stroops);
  const whole = v / 10_000_000n;
  const frac = (v < 0n ? -v : v) % 10_000_000n;
  const fracStr = frac.toString().padStart(7, '0').replace(/0+$/, '');
  return fracStr ? `${whole}.${fracStr} XLM` : `${whole} XLM`;
}

async function waitForSettleable({ contractId, source, circleId, targetTs, label }) {
  for (;;) {
    const ledgerTs = await getLatestLedgerTimestamp();
    const info = invokeContract({
      contractId,
      source,
      fn: 'get_round_info',
      args: ['--circle_id', String(circleId)],
      send: 'no',
    }).value;

    if (info?.can_settle === true) {
      return info;
    }

    const remaining = Math.max(2, Number(targetTs) - ledgerTs);
    const waitSecs = Math.min(remaining, 10);
    console.log(
      `   Waiting ${waitSecs}s for ${label} (ledger=${ledgerTs}, target=${targetTs}, can_settle=${info?.can_settle})...`
    );
    await sleep(waitSecs * 1000);
  }
}

function buildDemoMarkdown(report) {
  const lines = [
    '# Ajo Testnet Demo Run',
    '',
    `Verified end-to-end 4-member rotating savings circle on Stellar Testnet with a deliberate missed contribution (\`${SKIP_MEMBER_NAME}\` skipped Round ${SKIP_ROUND + 1}) automatically covered from collateral stake.`,
    '',
    '## Run Summary',
    '',
    `- **Run timestamp**: ${report.timestamp}`,
    `- **Network**: ${report.network}`,
    `- **Contract ID**: \`${report.contractId}\``,
    `- **Token (Native XLM SAC)**: \`${report.tokenContractId}\``,
    `- **Circle ID**: \`${report.circleId}\``,
    `- **Parameters**: ${report.config.maxMembers} members, ${formatXlm(report.config.contributionStroops)} contribution/round, ${formatXlm(report.config.stakeStroops)} stake, ${report.config.periodSecs}s period, ${report.config.graceSecs}s grace`,
    `- **Verification**: **${report.verification.passed ? 'PASS' : 'FAIL'}**`,
    '',
    '## Participants',
    '',
    '| Identity | Address | Missed Rounds | Claimed Payout | Withdrawn Stake |',
    '| --- | --- | ---: | ---: | ---: |',
  ];

  for (const m of report.verification.members) {
    lines.push(
      `| \`${m.name}\` | \`${m.address}\` | ${m.missed} | ${formatXlm(m.claimedStroops)} | ${formatXlm(m.withdrawnStroops)} |`
    );
  }

  lines.push(
    '',
    '## Transactions',
    '',
    '| # | Step | Actor | Tx Hash |',
    '| ---: | --- | --- | --- |'
  );

  report.steps.forEach((step, idx) => {
    const hashCell = step.txHash
      ? `[${step.txHash.slice(0, 12)}...](${step.explorerUrl})`
      : 'n/a';
    lines.push(`| ${idx + 1} | ${step.label} | \`${step.actor}\` | ${hashCell} |`);
  });

  lines.push('');
  return lines.join('\n');
}

async function main() {
  if (!fs.existsSync(TESTNET_JSON_PATH)) {
    throw new Error(
      `Missing ${path.relative(ROOT_DIR, TESTNET_JSON_PATH)}. Run "npm run deploy:testnet" first.`
    );
  }

  const deployment = JSON.parse(fs.readFileSync(TESTNET_JSON_PATH, 'utf8'));
  const { contractId, tokenContractId } = deployment;
  const { periodSecs, graceSecs } = parseArgs(process.argv.slice(2));

  console.log('=== Ajo Testnet End-to-End Demo ===\n');
  console.log(`Contract ID: ${contractId}`);
  console.log(`Token ID:    ${tokenContractId}`);
  console.log(
    `Parameters:  4 members, ${formatXlm(CONTRIBUTION_STROOPS)} contribution, ${formatXlm(STAKE_STROOPS)} stake, period=${periodSecs}s, grace=${graceSecs}s\n`
  );

  // 1. Prepare 4 throwaway testnet identities (idempotent across re-runs).
  console.log('1. Preparing demo identities (demo-1..demo-4)...');
  const members = [];
  for (let i = 1; i <= MAX_MEMBERS; i += 1) {
    members.push(await ensureIdentity(`demo-${i}`));
  }

  const steps = [];
  const recordStep = (label, actor, res, extra = {}) => {
    const entry = {
      label,
      actor,
      txHash: res.txHash,
      explorerUrl: res.txHash ? `${EXPLORER_TX_BASE}${res.txHash}` : null,
      ...extra,
    };
    steps.push(entry);
    console.log(`   [TX] ${label} (${actor}): ${res.txHash}`);
    return entry;
  };

  // 2. Create circle.
  console.log('\n2. Creating circle...');
  const createRes = invokeContract({
    contractId,
    source: members[0].name,
    fn: 'create_circle',
    args: [
      '--creator',
      members[0].address,
      '--token',
      tokenContractId,
      '--max_members',
      String(MAX_MEMBERS),
      '--contribution',
      CONTRIBUTION_STROOPS.toString(),
      '--stake',
      STAKE_STROOPS.toString(),
      '--period_secs',
      String(periodSecs),
      '--grace_secs',
      String(graceSecs),
    ],
  });
  const circleId = Number(createRes.value);
  recordStep(`Create circle #${circleId}`, members[0].name, createRes, { circleId });

  // 3. All 4 members join.
  console.log(`\n3. Joining circle #${circleId}...`);
  for (const m of members) {
    const joinRes = invokeContract({
      contractId,
      source: m.name,
      fn: 'join',
      args: ['--circle_id', String(circleId), '--member', m.address],
    });
    recordStep(`${m.name} joins circle #${circleId}`, m.name, joinRes);
  }

  // Track contributions paid directly per member for final net verification.
  const directPaidByMember = new Map(members.map((m) => [m.name, 0n]));

  // 4. Execute all 4 rounds.
  for (let round = 0; round < MAX_MEMBERS; round += 1) {
    const recipient = members[round];
    const roundInfo = invokeContract({
      contractId,
      source: members[0].name,
      fn: 'get_round_info',
      args: ['--circle_id', String(circleId)],
      send: 'no',
    }).value;

    const roundNum = round + 1;
    const roundEnd = Number(roundInfo.end_time);
    const graceEnd = roundEnd + graceSecs;
    console.log(
      `\n4.${roundNum}. Round ${roundNum} (recipient: ${recipient.name}, start=${roundInfo.start_time}, end=${roundEnd}, grace_end=${graceEnd})`
    );

    let hasSkip = false;
    for (let idx = 0; idx < MAX_MEMBERS; idx += 1) {
      if (idx === round) continue;
      const payer = members[idx];

      if (round === SKIP_ROUND && payer.name === SKIP_MEMBER_NAME) {
        hasSkip = true;
        console.log(
          `   [SKIP] ${payer.name} deliberately skips Round ${roundNum} (stake will cover ${formatXlm(CONTRIBUTION_STROOPS)})`
        );
        continue;
      }

      const contribRes = invokeContract({
        contractId,
        source: payer.name,
        fn: 'contribute',
        args: ['--circle_id', String(circleId), '--member', payer.address],
      });
      directPaidByMember.set(
        payer.name,
        directPaidByMember.get(payer.name) + CONTRIBUTION_STROOPS
      );
      recordStep(
        `Round ${roundNum}: ${payer.name} contributes ${formatXlm(CONTRIBUTION_STROOPS)}`,
        payer.name,
        contribRes,
        { round: roundNum }
      );
    }

    const targetTs = hasSkip ? graceEnd : roundEnd;
    await waitForSettleable({
      contractId,
      source: members[0].name,
      circleId,
      targetTs,
      label: hasSkip
        ? `Round ${roundNum} grace_end (default cover)`
        : `Round ${roundNum} round_end`,
    });

    const settleRes = invokeContract({
      contractId,
      source: members[0].name,
      fn: 'settle_round',
      args: ['--circle_id', String(circleId)],
    });
    recordStep(
      `Round ${roundNum}: settle_round (recipient=${recipient.name}${hasSkip ? ', 1 covered from stake' : ''})`,
      members[0].name,
      settleRes,
      { round: roundNum, recipient: recipient.name, coveredFromStake: hasSkip ? 1 : 0 }
    );
  }

  // 5. After final round, every member claims payout and withdraws remaining stake.
  console.log(`\n5. Claiming payouts and withdrawing stakes for circle #${circleId}...`);
  const claimedByMember = new Map();
  const withdrawnByMember = new Map();

  for (const m of members) {
    const claimRes = invokeContract({
      contractId,
      source: m.name,
      fn: 'claim_payout',
      args: ['--circle_id', String(circleId), '--member', m.address],
    });
    const claimed = BigInt(claimRes.value);
    claimedByMember.set(m.name, claimed);
    recordStep(
      `${m.name} claims payout (${formatXlm(claimed)})`,
      m.name,
      claimRes,
      { amountStroops: claimed.toString() }
    );
  }

  for (const m of members) {
    const withdrawRes = invokeContract({
      contractId,
      source: m.name,
      fn: 'withdraw_stake',
      args: ['--circle_id', String(circleId), '--member', m.address],
    });
    const withdrawn = BigInt(withdrawRes.value);
    withdrawnByMember.set(m.name, withdrawn);
    recordStep(
      `${m.name} withdraws stake (${formatXlm(withdrawn)})`,
      m.name,
      withdrawRes,
      { amountStroops: withdrawn.toString() }
    );
  }

  // 6. Read final on-chain state and assert all invariants.
  console.log('\n6. Verifying final on-chain state via get_circle and get_member...');
  const finalCircle = invokeContract({
    contractId,
    source: members[0].name,
    fn: 'get_circle',
    args: ['--circle_id', String(circleId)],
    send: 'no',
  }).value;

  const expectedPot = CONTRIBUTION_STROOPS * BigInt(MAX_MEMBERS - 1);
  const failures = [];
  const memberSummaries = [];

  const isCompleted =
    finalCircle.status === 'Completed' || finalCircle.status === 2;
  if (!isCompleted) {
    failures.push(`Circle status expected Completed, got ${JSON.stringify(finalCircle.status)}`);
  }
  if (Number(finalCircle.current_round) !== MAX_MEMBERS) {
    failures.push(`Circle current_round expected ${MAX_MEMBERS}, got ${finalCircle.current_round}`);
  }

  for (const m of members) {
    const state = invokeContract({
      contractId,
      source: members[0].name,
      fn: 'get_member',
      args: ['--circle_id', String(circleId), '--member', m.address],
      send: 'no',
    }).value;

    const missed = Number(state.missed);
    const stakeLeft = BigInt(state.stake_left);
    const claimable = BigInt(state.claimable);
    const stakeWithdrawn = Boolean(state.stake_withdrawn);
    const claimed = claimedByMember.get(m.name);
    const withdrawn = withdrawnByMember.get(m.name);
    const directPaid = directPaidByMember.get(m.name);

    const expectedMissed = m.name === SKIP_MEMBER_NAME ? 1 : 0;
    const expectedWithdrawn =
      STAKE_STROOPS - BigInt(expectedMissed) * CONTRIBUTION_STROOPS;
    const totalDeposited = STAKE_STROOPS + directPaid;
    const totalReceived = claimed + withdrawn;
    const netPrincipal = totalReceived - totalDeposited;

    if (missed !== expectedMissed) {
      failures.push(`${m.name}: expected missed=${expectedMissed}, got ${missed}`);
    }
    if (stakeLeft !== 0n) {
      failures.push(`${m.name}: expected final stake_left=0, got ${stakeLeft}`);
    }
    if (claimable !== 0n) {
      failures.push(`${m.name}: expected final claimable=0, got ${claimable}`);
    }
    if (!stakeWithdrawn) {
      failures.push(`${m.name}: expected stake_withdrawn=true, got false`);
    }
    if (claimed !== expectedPot) {
      failures.push(`${m.name}: expected claimed=${expectedPot}, got ${claimed}`);
    }
    if (withdrawn !== expectedWithdrawn) {
      failures.push(
        `${m.name}: expected withdrawn=${expectedWithdrawn}, got ${withdrawn}`
      );
    }
    if (netPrincipal !== 0n) {
      failures.push(
        `${m.name}: expected net principal change=0, got ${netPrincipal}`
      );
    }

    memberSummaries.push({
      name: m.name,
      address: m.address,
      missed,
      finalStakeLeftStroops: stakeLeft.toString(),
      finalClaimableStroops: claimable.toString(),
      stakeWithdrawn,
      directPaidStroops: directPaid.toString(),
      claimedStroops: claimed.toString(),
      withdrawnStroops: withdrawn.toString(),
      netPrincipalStroops: netPrincipal.toString(),
    });
  }

  const passed = failures.length === 0;
  const report = {
    timestamp: new Date().toISOString(),
    network: NETWORK,
    contractId,
    tokenContractId,
    circleId,
    VITE_DEMO_CIRCLE_ID: String(circleId),
    config: {
      maxMembers: MAX_MEMBERS,
      contributionStroops: CONTRIBUTION_STROOPS.toString(),
      stakeStroops: STAKE_STROOPS.toString(),
      periodSecs,
      graceSecs,
    },
    steps,
    verification: {
      passed,
      failures,
      members: memberSummaries,
    },
  };

  fs.mkdirSync(path.dirname(DEMO_JSON_PATH), { recursive: true });
  fs.writeFileSync(DEMO_JSON_PATH, `${JSON.stringify(report, null, 2)}\n`, 'utf8');

  fs.mkdirSync(path.dirname(DEMO_MD_PATH), { recursive: true });
  fs.writeFileSync(DEMO_MD_PATH, buildDemoMarkdown(report), 'utf8');

  upsertEnvVar(WEB_ENV_PATH, 'VITE_DEMO_CIRCLE_ID', String(circleId));

  console.log(`\nSaved ${path.relative(ROOT_DIR, DEMO_JSON_PATH)}`);
  console.log(`Saved ${path.relative(ROOT_DIR, DEMO_MD_PATH)}`);
  console.log(`Updated ${path.relative(ROOT_DIR, WEB_ENV_PATH)} with VITE_DEMO_CIRCLE_ID=${circleId}`);

  console.log('\n=== Final Member Summary ===');
  for (const s of memberSummaries) {
    console.log(
      `  ${s.name} (${s.address}): missed=${s.missed}, claimed=${formatXlm(s.claimedStroops)}, withdrawn=${formatXlm(s.withdrawnStroops)}, net=${formatXlm(s.netPrincipalStroops)}`
    );
  }

  if (!passed) {
    console.error('\nVerification failures:');
    for (const f of failures) {
      console.error(`  - ${f}`);
    }
    console.log('\nRESULT: FAIL');
    process.exit(1);
  }

  console.log('\nRESULT: PASS');
}

main().catch((err) => {
  console.error(`\nDemo run failed: ${err.message}`);
  console.log('\nRESULT: FAIL');
  process.exit(1);
});
