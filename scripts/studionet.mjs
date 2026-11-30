import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, writeFile, access } from 'node:fs/promises';
import { createAccount } from 'genlayer-js';
import { client, createClient, studionet, execution, leaderReceipt, studioFees, fundDemo, read, chainHex } from '../src/chain.js';

const file = path => new URL('../' + path, import.meta.url);
const code = await readFile(file('contracts/nocturne.py'), 'utf8');
const journal = file('evidence/studionet.json');
if (await access(journal).then(() => true, () => false)) throw Error('An acceptance journal already exists.');
assert.equal(await client.request({ method: 'eth_chainId' }), chainHex);
const [scheduler, saturn, mars] = Array.from({ length: 3 }, () => createAccount());
const wallets = { scheduler: scheduler.address, saturn: saturn.address, mars: mars.address };
const evidence = { chainId: 61999, signing: 'Independent ephemeral Studionet test wallets, SDK signatures', wallets,
  sourceSha256: createHash('sha256').update(code).digest('hex'), transactions: [] };
let pending = Promise.resolve();
function save() {
  const snapshot = JSON.stringify(evidence, (_, value) => typeof value === 'bigint' ? String(value) : value, 2);
  pending = pending.then(() => writeFile(journal, snapshot + '\n'));
  return pending;
}
const signer = account => createClient({ chain: studionet, account });
let address;
async function confirm(label, hash, expected = 'SUCCESS', readback) {
  const entry = { label, hash };
  evidence.transactions.push(entry);
  await save();
  console.log(label, hash);
  const receipt = await client.waitForTransactionReceipt({ hash, waitUntil: 'finalized', fullTransaction: true, retries: 100, interval: 3500 });
  entry.status = receipt.statusName;
  entry.execution = execution(receipt);
  entry.consensus = receipt.result_name ?? receipt.resultName;
  entry.result = leaderReceipt(receipt)?.result;
  entry.votes = Object.values(receipt.consensus_data?.votes ?? {});
  if (entry.execution === 'ERROR' && entry.result?.status !== 'rollback') {
    entry.runtimeError = leaderReceipt(receipt)?.genvm_result?.stderr?.slice(-5000);
  }
  if (readback) entry.latestFinal = await readback();
  await save();
  console.log(label, entry.status, entry.execution, entry.latestFinal?.state ?? entry.result?.status);
  assert.equal(entry.status, 'FINALIZED');
  assert.equal(entry.execution, expected);
  if (expected === 'SUCCESS') assert.equal(entry.consensus, 'MAJORITY_AGREE');
  if (expected === 'ERROR') assert.equal(entry.result?.status, 'rollback');
  return { receipt, entry };
}

const windowAt = async id => JSON.parse(await read(address, 'window', [BigInt(id)]));
const count = async () => Number(await read(address, 'count'));
const write = async (label, account, func, args, id, expected) => confirm(label,
  await signer(account).writeContract({ address, functionName: func, args, fees: await studioFees(account.address) }),
  expected, id ? () => windowAt(id) : count);

for (const account of [scheduler, saturn, mars]) await fundDemo(account.address);
const deployment = await confirm('Deploy', await signer(scheduler).deployContract({ code, args: [], fees: await studioFees(scheduler.address) }));
address = deployment.receipt.data.contract_address;
assert.match(address, /^0x[0-9a-fA-F]{40}$/);
evidence.address = address;
assert.equal(await client.getContractCode(address), code);
assert.equal(await count(), 0);
deployment.entry.latestFinal = 0;
await save();
await writeFile(file('public/deployment.json'), JSON.stringify({ address, deploymentHash: deployment.entry.hash }, null, 2) + '\n');

assert.equal((await write('Open night window', scheduler, 'open_window', ['Saturn after dark', '2026-12-03T08', 20n])).entry.latestFinal, 1);
const second = write('Open daylight window', scheduler, 'open_window', ['Daylight exclusion', '2026-12-03T20', 20n]);
const firstBid = write('Nominate Saturn', saturn, 'nominate', [1n, '699'], 1);
const secondBid = write('Nominate Mars', mars, 'nominate', [1n, '499'], 1);
const openings = await Promise.allSettled([second, firstBid, secondBid]);
for (const result of openings) if (result.status === 'rejected') throw result.reason;
assert.equal(openings[0].value.entry.latestFinal, 2);
assert.equal((await windowAt(1)).candidates.length, 2);
const daylightApplication = write('Nominate daytime Saturn', saturn, 'nominate', [2n, '699'], 2);
const nightAllocation = write('Allocate verified candidates', scheduler, 'allocate', [1n], 1);
const evaluations = await Promise.allSettled([daylightApplication, nightAllocation]);
for (const result of evaluations) if (result.status === 'rejected') throw result.reason;
const result = evaluations[1].value.entry.latestFinal;
assert.equal(result.state, 'OFFERED');
assert.equal(result.winner.toLowerCase(), saturn.address.toLowerCase());
assert.equal(result.candidates.find(c => c.target === '499').eligible, false);
const negative = write('Reject losing applicant', mars, 'claim', [1n], 1, 'ERROR');
const booking = write('Confirm selected reservation', saturn, 'claim', [1n], 1);
const daylight = write('Close daylight window', scheduler, 'allocate', [2n], 2);
const outcomes = await Promise.allSettled([negative, booking, daylight]);
for (const entry of outcomes) if (entry.status === 'rejected') throw entry.reason;
assert.equal(outcomes[1].value.entry.latestFinal.state, 'RESERVED');
assert.equal(outcomes[2].value.entry.latestFinal.state, 'UNALLOCATED');
assert.equal(outcomes[2].value.entry.latestFinal.reason, 'TWILIGHT');
const duplicate = await write('Reject duplicate confirmation', saturn, 'claim', [1n], 1, 'ERROR');
assert.equal(duplicate.entry.latestFinal.state, 'RESERVED');
const repeatedWindow = await write('Reject duplicate observing hour', scheduler, 'open_window', ['Duplicate window', '2026-12-03T08', 20n], 1, 'ERROR');
assert.equal(repeatedWindow.entry.result.payload, 'This observatory program already has a window at that hour');
assert.equal(repeatedWindow.entry.latestFinal.state, 'RESERVED');
const final = { night: await windowAt(1), daylight: await windowAt(2) };
evidence.latestFinal = final;
await save();
const receipts = { 1: outcomes[1].value.entry.hash, 2: outcomes[2].value.entry.hash };
await writeFile(file('public/deployment.json'), JSON.stringify({ address, deploymentHash: deployment.entry.hash, receipts }, null, 2) + '\n');
