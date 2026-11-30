import { createAccount } from 'genlayer-js';
import { getAddress } from 'viem';
import { chainHex, client, createClient, formatEther, fundDemo, studionet, explorer, rpc } from './chain.js';

export function configureWallet(onChange) {
  const $ = id => document.getElementById(id);
  const discovery = new Map();
  const demos = new Map();
  let selection;
  let locked = false;
  let renderVersion = 0;
  const note = value => { $('wallet-note').textContent = value; };
  async function render() {
    const active = selection;
    const version = ++renderVersion;
    $('wallet-open').textContent = active?.name ?? 'Connect Wallet';
    $('wallet-open').disabled = locked;
    $('wallet-open').title = active?.address ?? '';
    $('switch').hidden = !active?.provider || active.network === chainHex;
    $('fund').hidden = !active?.account;
    $('identity').textContent = active ? `${active.name} · ${active.address} · ${active.network === chainHex ? 'Stable Studionet (61999)' : 'Wrong network'}` : 'No wallet connected.';
    onChange();
    if (active?.network !== chainHex) return;
    try {
      const balance = await client.getBalance({ address: active.address });
      if (version === renderVersion) $('identity').append(` · ${formatEther(balance)} GEN`);
    } catch {
      if (version === renderVersion) $('identity').append(' · Balance unavailable');
    }
  }
  function disconnect() {
    selection?.removeListeners?.();
    selection = undefined;
    render();
  }
  async function refresh(active, accounts) {
    const [addresses, network] = await Promise.all([accounts ?? active.provider.request({ method: 'eth_accounts' }),
      active.provider.request({ method: 'eth_chainId' })]);
    if (selection !== active) return;
    if (!addresses.length) { disconnect(); return; }
    active.address = getAddress(addresses[0]);
    active.network = network;
    render();
  }
  async function connect(name, provider) {
    if (locked) return;
    if (!provider) { note(`${name} is unavailable in this browser.`); return; }
    try {
      const accounts = await provider.request({ method: 'eth_requestAccounts' });
      if (!accounts.length) throw Error('Wallet did not authorize an account.');
      disconnect();
      const active = { name, provider, address: getAddress(accounts[0]) };
      selection = active;
      if (provider.on && provider.removeListener) {
        const update = list => refresh(active, list).catch(() => { if (selection === active) disconnect(); });
        const callbacks = { accountsChanged: update, chainChanged: () => update(), disconnect: () => {
          if (selection === active) disconnect();
        } };
        for (const [event, callback] of Object.entries(callbacks)) provider.on(event, callback);
        active.removeListeners = () => {
          for (const [event, callback] of Object.entries(callbacks)) provider.removeListener(event, callback);
        };
      }
      await refresh(active, accounts);
      note('');
    } catch (error) {
      if (selection?.provider === provider && !selection.network) disconnect();
      note(error.message);
    }
  }
  function providers() {
    const ethereum = window.ethereum;
    const injected = ethereum?.providers ?? (ethereum ? [ethereum] : []);
    const options = [
      ['MetaMask', /metamask/i, injected.find(p => p.isMetaMask && !p.isOKExWallet && !p.isOkxWallet)],
      ['OKX Wallet', /okx|okex/i, window.okxwallet ?? injected.find(p => p.isOKExWallet || p.isOkxWallet)],
    ];
    $('providers').replaceChildren(...options.map(([name, pattern, fallback]) => {
      const match = [...discovery.values()].find(p => pattern.test(p.info.rdns + ' ' + p.info.name));
      const button = document.createElement('button');
      button.className = 'outline';
      button.textContent = name;
      button.onclick = () => connect(name, match?.provider ?? fallback);
      return button;
    }));
  }
  window.addEventListener('eip6963:announceProvider', event => {
    const detail = event.detail;
    if (!detail?.provider?.request || !detail.info?.uuid) return;
    discovery.set(detail.info.uuid, detail);
    providers();
  });
  window.dispatchEvent(new Event('eip6963:requestProvider'));
  for (const button of document.querySelectorAll('[data-demo]')) button.onclick = () => {
    if (locked) return;
    disconnect();
    const name = button.dataset.demo;
    if (!demos.has(name)) demos.set(name, createAccount());
    const account = demos.get(name);
    selection = { name: 'Demo ' + name.toLowerCase(), address: account.address, network: chainHex, account };
    note('');
    render();
  };
  $('wallet-open').onclick = () => {
    if (locked) return;
    providers();
    render();
    $('wallet').showModal();
  };
  $('disconnect').onclick = () => { if (!locked) disconnect(); };
  $('reset').onclick = () => {
    if (locked) return;
    if (selection?.account) disconnect();
    demos.clear();
    note('Demo signing keys discarded.');
  };
  $('fund').onclick = async () => {
    const active = selection;
    if (!active?.account || locked) return;
    $('fund').disabled = true;
    try {
      await fundDemo(active.address);
      note('Studionet test GEN is available.');
      render();
    } catch (error) { note(error.message); }
    finally { $('fund').disabled = false; }
  };
  $('switch').onclick = async () => {
    const active = selection;
    if (!active?.provider || locked) return;
    const { provider } = active;
    const switchChain = () => provider.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: chainHex }] });
    try {
      try { await switchChain(); }
      catch (error) {
        if (error.code !== 4902) throw error;
        await provider.request({ method: 'wallet_addEthereumChain', params: [{
          chainId: chainHex, chainName: 'Stable Studionet', rpcUrls: [rpc],
          nativeCurrency: studionet.nativeCurrency, blockExplorerUrls: [explorer],
        }] });
        await switchChain();
      }
      await refresh(active);
      note('');
    } catch (error) { note(error.message); }
  };
  return {
    active: () => selection,
    lock(value) { locked = value; render(); },
    async signer(active, address) {
      const checkIdentity = async () => {
        if (active !== selection || active.address !== address || active.network !== chainHex) throw Error('Wallet changed. Review the transaction again.');
        if (!active.provider) return;
        const [accounts, network] = await Promise.all(['eth_accounts', 'eth_chainId'].map(method => active.provider.request({ method })));
        if (active !== selection || accounts[0]?.toLowerCase() !== address.toLowerCase() || network !== chainHex) throw Error('Wallet or network changed. Review the transaction again.');
      };
      await checkIdentity();
      const provider = active.provider && { async request(request) {
        if (request.method === 'eth_sendTransaction' || request.method === 'eth_signTransaction') await checkIdentity();
        return active.provider.request(request);
      } };
      return createClient({ chain: studionet, account: active.account ?? address, provider });
    },
  };
}
