import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { client, execution, read } from '../src/chain.js';

const file = path => new URL('../' + path, import.meta.url);
const cfg = JSON.parse(await readFile(file('public/deployment.json')));
const evidence = JSON.parse(await readFile(file('evidence/studionet.json')));
const source = await readFile(file('contracts/nocturne.py'), 'utf8');
const deployed = await client.getContractCode(cfg.address);
assert.equal(source, deployed, 'The deployed source differs from the repository source.');
assert.equal(cfg.address, evidence.address);
const sha256 = createHash('sha256').update(deployed).digest('hex');
assert.equal(sha256, evidence.sourceSha256);
if (process.argv[2]) await writeFile(process.argv[2], deployed);
console.log(JSON.stringify({ address: cfg.address, sha256, exactMatch: true }, null, 2));
const receipts = await Promise.all(evidence.transactions.map(record => client.getTransaction({ hash: record.hash })));
for (const [index, record] of evidence.transactions.entries()) {
  const receipt = receipts[index];
  assert.equal(receipt.statusName, 'FINALIZED');
  assert.equal(execution(receipt), record.execution);
  assert.equal(receipt.result_name ?? receipt.resultName, record.consensus);
  if (record.result?.status === 'rollback') {
    const leader = receipt.consensus_data?.leader_receipt;
    assert.equal((Array.isArray(leader) ? leader[0] : leader)?.result?.payload, record.result.payload);
  }
  console.log(record.label, record.hash, receipt.statusName, record.execution, record.consensus);
}
for (const [id, snapshot] of [[1n, evidence.latestFinal.night], [2n, evidence.latestFinal.daylight]]) {
  assert.ok(snapshot);
  const latestFinal = JSON.parse(await read(cfg.address, 'window', [id]));
  assert.deepEqual(latestFinal, snapshot);
  console.log('latest-final', id.toString(), JSON.stringify(latestFinal));
}
