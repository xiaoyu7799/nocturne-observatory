import { createClient } from 'genlayer-js';
import { studionet } from 'genlayer-js/chains';
import { formatEther } from 'viem';

export { createClient, studionet, formatEther };
export const client = createClient({ chain: studionet });
export const chainHex = '0xf22f';
export const rpc = 'https://studio.genlayer.com/api';
export const explorer = 'https://explorer-studio.genlayer.com';
export const finalState = 'latest-final';

export const read = (address, functionName, args = []) =>
  client.readContract({ address, functionName, args, transactionHashVariant: finalState });

export function leaderReceipt(receipt) {
  const leader = receipt.consensus_data?.leader_receipt;
  return Array.isArray(leader) ? leader[0] : leader;
}
export const execution = receipt => leaderReceipt(receipt)?.execution_result;

export function refusal(receipt) {
  const result = leaderReceipt(receipt)?.result;
  return result?.status === 'rollback' && typeof result.payload === 'string' ? result.payload : '';
}

export async function studioFees(account) {
  const { enabled, defaultFees } = await client.request({ method: 'sim_getFeeConfig', params: [] });
  if (!enabled || !defaultFees) throw Error('Stable Studionet fee configuration unavailable.');
  const { distribution, feeValue } = defaultFees;
  const fees = {
    distribution: Object.fromEntries(Object.entries(distribution).map(([key, value]) =>
      [key, Array.isArray(value) ? value.map(BigInt) : BigInt(value)])),
    feeValue: BigInt(feeValue),
  };
  if (await client.getBalance({ address: account }) < fees.feeValue) throw Error('Insufficient Studionet test GEN. Fund the selected test wallet and try again.');
  return fees;
}

export async function fundDemo(address) {
  if (await client.getBalance({ address }) > 0n) return;
  if (await client.request({ method: 'eth_chainId' }) !== chainHex) throw Error('Unexpected RPC network.');
  await client.request({ method: 'sim_fundAccount', params: [address, 1000000000000000000] });
  if (await client.getBalance({ address }) === 0n) throw Error('Studionet faucet did not credit this address.');
}
