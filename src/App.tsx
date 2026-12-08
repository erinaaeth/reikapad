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

function getInjectedProvider(): EIP1193Provider | null {
  const eth = (window as unknown as { ethereum?: EIP1193Provider }).ethereum;
  return eth ?? null;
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

  async function connect() {
    setConnectError(null);
    const provider = getInjectedProvider();
    if (!provider) {
      setConnectError(
        'No injected wallet found. Install MetaMask (or another injected wallet) and reload the page.',
      );
      return;
    }
    try {
      const wc = createWalletClient({
        chain: GIWA_SEPOLIA,
        transport: custom(provider),
      });
      const [address] = await wc.requestAddresses();
      const id = await wc.getChainId();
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
    const provider = getInjectedProvider();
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
  }, []);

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
              }}
            >
              Disconnect
            </button>
          </div>
        ) : (
          <div>
            <button type="button" className="primary" onClick={() => void connect()}>
              Connect wallet
            </button>{' '}
            <span className="muted">
              Injected wallet only (MetaMask etc.). No wallet, keys or seeds
              are ever created here.
            </span>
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
