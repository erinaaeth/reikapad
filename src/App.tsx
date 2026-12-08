import { useEffect, useMemo, useState } from 'react';
import {
  createPublicClient,
  createWalletClient,
  custom,
  http,
  type Address,
  type EIP1193Provider,
  type PublicClient,
  type WalletClient,
} from 'viem';
import {
  GIWA_CHAIN_ID,
  GIWA_DEPLOYMENT,
  GIWA_EXPLORER_URL,
  GIWA_RPC_URL,
  GIWA_SEPOLIA,
  GIWA_TARGETS,
  PREFERRED_FEE_BPS,
  bpsToPercent,
  explorerAddress,
  shortAddress,
  verifyDeployment,
  type ConfigPreset,
  type DeploymentVerification,
} from './lib/ammora';
import { loadLaunches, removeLaunch, type SavedLaunch } from './lib/tx';
import ConfigCatalog from './components/ConfigCatalog';
import LaunchForm from './components/LaunchForm';
import TradePanel from './components/TradePanel';
import GraduationPanel from './components/GraduationPanel';

type Tab = 'configs' | 'launch' | 'trade' | 'graduation';

type InjectedProvider = EIP1193Provider & {
  isMetaMask?: boolean;
  isBitKeep?: boolean;
  providers?: InjectedProvider[];
};

interface ProviderOption {
  id: string;
  name: string;
  provider: InjectedProvider;
}

interface EIP6963ProviderDetail {
  info: { uuid: string; name: string; icon: string; rdns: string };
  provider: InjectedProvider;
}

function providerName(p: InjectedProvider, fallback: string): string {
  if (p.isBitKeep) return 'Bitget Wallet';
  if (p.isMetaMask) return 'MetaMask';
  return fallback;
}

function discoverProviders(): Promise<ProviderOption[]> {
  return new Promise((resolve) => {
    const found = new Map<string, ProviderOption>();
    const add = (id: string, name: string, p: InjectedProvider) => {
      if ([...found.values()].some((o) => o.provider === p)) return;
      found.set(id, { id, name, provider: p });
    };
    const onAnnounce = (event: Event) => {
      const detail = (event as CustomEvent<EIP6963ProviderDetail>).detail;
      if (!detail?.info?.uuid || !detail.provider) return;
      add(detail.info.uuid, detail.info.name, detail.provider);
    };
    window.addEventListener('eip6963:announceProvider', onAnnounce);
    window.dispatchEvent(new Event('eip6963:requestProvider'));
    window.setTimeout(() => {
      window.removeEventListener('eip6963:announceProvider', onAnnounce);
      const eth = (window as unknown as { ethereum?: InjectedProvider }).ethereum;
      if (eth) {
        if (Array.isArray(eth.providers) && eth.providers.length > 0) {
          eth.providers.forEach((p, i) => {
            add(`legacy-${i}`, providerName(p, `Wallet ${i + 1}`), p);
          });
        } else {
          add('legacy', providerName(eth, 'Injected wallet'), eth);
        }
      }
      const bitkeep = (window as unknown as { bitkeep?: { ethereum?: InjectedProvider } }).bitkeep?.ethereum;
      if (bitkeep) add('bitkeep', 'Bitget Wallet', bitkeep);
      resolve([...found.values()]);
    }, 400);
  });
}

export default function App() {
  const publicClient: PublicClient = useMemo(
    () =>
      createPublicClient({
        chain: GIWA_SEPOLIA,
        transport: http(GIWA_RPC_URL),
      }),
    [],
  );

  const [account, setAccount] = useState<Address | null>(null);
  const [walletClient, setWalletClient] = useState<WalletClient | null>(null);
  const [provider, setProvider] = useState<InjectedProvider | null>(null);
  const [providers, setProviders] = useState<ProviderOption[]>([]);
  const [discovering, setDiscovering] = useState(true);
  const [chainId, setChainId] = useState<number | null>(null);
  const [connectError, setConnectError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('configs');
  const [preset, setPreset] = useState<ConfigPreset | null>(null);
  const [launches, setLaunches] = useState<SavedLaunch[]>(() => loadLaunches());
  const [verification, setVerification] =
    useState<DeploymentVerification | null>(null);
  const [verifying, setVerifying] = useState(false);

  async function refreshVerification() {
    setVerifying(true);
    try {
      const v = await verifyDeployment(publicClient);
      setVerification(v);
    } catch {
      setVerification(null);
    } finally {
      setVerifying(false);
    }
  }

  useEffect(() => {
    void refreshVerification();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    let active = true;
    void discoverProviders().then((options) => {
      if (!active) return;
      setProviders(options);
      setDiscovering(false);
    });
    return () => {
      active = false;
    };
  }, []);

  async function connect(option: ProviderOption) {
    setConnectError(null);
    try {
      const wc = createWalletClient({
        chain: GIWA_SEPOLIA,
        transport: custom(option.provider),
      });
      const [address] = await wc.requestAddresses();
      const id = await wc.getChainId();
      setProvider(option.provider);
      setWalletClient(wc);
      setAccount(address);
      setChainId(id);
      if (id !== GIWA_CHAIN_ID) {
        await switchToGiwa(wc);
      }
    } catch (e) {
      setConnectError(
        e instanceof Error ? e.message : 'Wallet connection failed.',
      );
    }
  }

  async function switchToGiwa(wc: WalletClient) {
    try {
      await wc.switchChain({ id: GIWA_CHAIN_ID });
      setChainId(GIWA_CHAIN_ID);
    } catch {
      // Chain not added in the wallet yet — add it.
      try {
        await wc.addChain({ chain: GIWA_SEPOLIA });
        setChainId(GIWA_CHAIN_ID);
      } catch (e) {
        setConnectError(
          `Could not switch to GIWA Sepolia (chain ${GIWA_CHAIN_ID}): ${
            e instanceof Error ? e.message : String(e)
          }`,
        );
      }
    }
  }

  useEffect(() => {
    if (!provider) return;
    const onAccounts = (accounts: unknown) => {
      const list = accounts as Address[];
      setAccount(list[0] ?? null);
      if (!list[0]) setWalletClient(null);
    };
    const onChain = (idHex: unknown) => {
      setChainId(parseInt(String(idHex), 16));
    };
    provider.on?.('accountsChanged', onAccounts);
    provider.on?.('chainChanged', onChain);
    return () => {
      provider.removeListener?.('accountsChanged', onAccounts);
      provider.removeListener?.('chainChanged', onChain);
    };
  }, [provider]);

  const onWrongChain = account !== null && chainId !== GIWA_CHAIN_ID;
  const connected = account !== null && walletClient !== null;

  return (
    <div className="app">
      <div className="banner">
        🧪 TESTNET ONLY — GIWA Sepolia (chain {GIWA_CHAIN_ID}). No mainnet,
        no real funds. Nothing is signed or sent without your explicit
        confirmation.
      </div>

      <header>
        <h1>ReikaPad</h1>
        <p className="muted">
          Token launchpad on Ammora (GIWA Sepolia) · SDK 0.3.9 · preferred
          owner fee {bpsToPercent(PREFERRED_FEE_BPS)} ({PREFERRED_FEE_BPS}{' '}
          bps) — matched against the live on-chain presets
        </p>
      </header>

      <section className="card wallet">
        {connected ? (
          <div>
            <strong>Connected:</strong> {shortAddress(account)}{' '}
            <a
              href={explorerAddress(account)}
              target="_blank"
              rel="noreferrer"
            >
              explorer
            </a>
            {onWrongChain ? (
              <span className="err">
                {' '}
                — wrong chain ({chainId}).{' '}
                <button
                  type="button"
                  onClick={() => void switchToGiwa(walletClient)}
                >
                  Switch to GIWA Sepolia
                </button>
              </span>
            ) : (
              <span className="ok"> — GIWA Sepolia ✓</span>
            )}{' '}
            <button
              type="button"
              onClick={() => {
                setAccount(null);
                setWalletClient(null);
                setProvider(null);
                setChainId(null);
              }}
            >
              Disconnect
            </button>
          </div>
        ) : (
          <div>
            {discovering ? (
              <span className="muted">Looking for injected wallets…</span>
            ) : providers.length > 0 ? (
              providers.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  className="primary"
                  onClick={() => void connect(option)}
                >
                  Connect {option.name}
                </button>
              ))
            ) : (
              <p className="muted">
                No injected wallet found. Install Bitget Wallet or MetaMask and
                reload the page.
              </p>
            )}
          </div>
        )}
        {connectError && <p className="err">{connectError}</p>}
        <details>
          <summary>Add GIWA Sepolia to your wallet manually</summary>
          <dl className="rows">
            <div className="row">
              <dt>Network name</dt>
              <dd>GIWA Sepolia</dd>
            </div>
            <div className="row">
              <dt>RPC URL</dt>
              <dd>
                <code>{GIWA_RPC_URL}</code>
              </dd>
            </div>
            <div className="row">
              <dt>Chain ID</dt>
              <dd>{GIWA_CHAIN_ID}</dd>
            </div>
            <div className="row">
              <dt>Currency symbol</dt>
              <dd>ETH</dd>
            </div>
            <div className="row">
              <dt>Explorer</dt>
              <dd>
                <a href={GIWA_EXPLORER_URL} target="_blank" rel="noreferrer">
                  {GIWA_EXPLORER_URL}
                </a>
              </dd>
            </div>
          </dl>
        </details>
      </section>

      <section className="card">
        <h2>Deployment (pinned by the SDK — never typed by hand)</h2>
        <p className="muted">
          {verification
            ? `Verified against the chain at block ${verification.blockNumber} — every address below exists on GIWA Sepolia.`
            : verifying
              ? 'Verifying deployment against the chain…'
              : 'Verification has not run yet.'}{' '}
          <button type="button" onClick={() => void refreshVerification()}>
            Re-verify
          </button>
        </p>
        <dl className="rows">
          <div className="row">
            <dt>Config Registry</dt>
            <dd>
              <a
                href={explorerAddress(GIWA_DEPLOYMENT.contracts.configRegistry)}
                target="_blank"
                rel="noreferrer"
              >
                {shortAddress(GIWA_DEPLOYMENT.contracts.configRegistry)}
              </a>
            </dd>
          </div>
          <div className="row">
            <dt>Launch Factory</dt>
            <dd>
              <a
                href={explorerAddress(GIWA_DEPLOYMENT.contracts.launchFactory)}
                target="_blank"
                rel="noreferrer"
              >
                {shortAddress(GIWA_DEPLOYMENT.contracts.launchFactory)}
              </a>
            </dd>
          </div>
          <div className="row">
            <dt>Graduation Adapter</dt>
            <dd>
              <a
                href={explorerAddress(GIWA_DEPLOYMENT.contracts.graduationAdapter)}
                target="_blank"
                rel="noreferrer"
              >
                {shortAddress(GIWA_DEPLOYMENT.contracts.graduationAdapter)}
              </a>
            </dd>
          </div>
          <div className="row">
            <dt>Fee Policy</dt>
            <dd>
              <a
                href={explorerAddress(GIWA_DEPLOYMENT.contracts.feePolicy)}
                target="_blank"
                rel="noreferrer"
              >
                {shortAddress(GIWA_DEPLOYMENT.contracts.feePolicy)}
              </a>
            </dd>
          </div>
          <div className="row">
            <dt>First-buy executor</dt>
            <dd>
              <a
                href={explorerAddress(GIWA_TARGETS.firstBuyExecutor)}
                target="_blank"
                rel="noreferrer"
              >
                {shortAddress(GIWA_TARGETS.firstBuyExecutor)}
              </a>
            </dd>
          </div>
        </dl>
      </section>

      <nav className="tabs">
        <button
          type="button"
          className={tab === 'configs' ? 'active' : ''}
          onClick={() => setTab('configs')}
        >
          1 · Fee presets
        </button>
        <button
          type="button"
          className={tab === 'launch' ? 'active' : ''}
          onClick={() => setTab('launch')}
        >
          2 · Launch
        </button>
        <button
          type="button"
          className={tab === 'trade' ? 'active' : ''}
          onClick={() => setTab('trade')}
        >
          3 · Trade
        </button>
        <button
          type="button"
          className={tab === 'graduation' ? 'active' : ''}
          onClick={() => setTab('graduation')}
        >
          4 · Graduation
        </button>
      </nav>

      {tab === 'configs' && (
        <ConfigCatalog
          publicClient={publicClient}
          selectedId={preset?.configId ?? null}
          onSelect={setPreset}
        />
      )}

      {tab === 'launch' &&
        (connected && !onWrongChain ? (
          <LaunchForm
            publicClient={publicClient}
            walletClient={walletClient}
            account={account}
            preset={preset}
            onLaunched={() => setLaunches(loadLaunches())}
          />
        ) : (
          <section className="card">
            <p>Connect your wallet on GIWA Sepolia to launch a token.</p>
          </section>
        ))}

      {tab === 'trade' &&
        (connected && !onWrongChain ? (
          <TradePanel
            publicClient={publicClient}
            walletClient={walletClient}
            account={account}
            presetCurve={launches[0]?.curve ?? null}
          />
        ) : (
          <section className="card">
            <p>Connect your wallet on GIWA Sepolia to trade.</p>
          </section>
        ))}

      {tab === 'graduation' &&
        (connected && !onWrongChain ? (
          <GraduationPanel
            publicClient={publicClient}
            walletClient={walletClient}
            account={account}
          />
        ) : (
          <section className="card">
            <p>Connect your wallet on GIWA Sepolia to check graduation.</p>
          </section>
        ))}

      <section className="card">
        <h2>Your launches (this browser)</h2>
        {launches.length === 0 ? (
          <p className="muted">
            No launches yet. Launch a token and it will appear here.
          </p>
        ) : (
          <ul className="launches">
            {launches.map((l) => (
              <li key={l.curve}>
                <strong>
                  {l.name} ({l.symbol})
                </strong>{' '}
                — curve{' '}
                <a
                  href={explorerAddress(l.curve)}
                  target="_blank"
                  rel="noreferrer"
                >
                  {shortAddress(l.curve)}
                </a>{' '}
                · token{' '}
                <a
                  href={explorerAddress(l.token)}
                  target="_blank"
                  rel="noreferrer"
                >
                  {shortAddress(l.token)}
                </a>{' '}
                · Config #{l.configId}{' '}
                <button
                  type="button"
                  onClick={() => setLaunches(removeLaunch(l.curve))}
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <footer className="muted small">
        ReikaPad — testnet only. Built with @ammora-protocol/sdk 0.3.9 and
        viem. Contract addresses come from the SDK&apos;s pinned GIWA Sepolia
        deployment; the app never invents addresses. On-chain flows (launch,
        trade, graduation) have not been tested here — no wallet with testnet
        funds exists in this environment.
      </footer>
    </div>
  );
}
