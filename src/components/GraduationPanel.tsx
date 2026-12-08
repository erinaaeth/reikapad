import { useState } from 'react';
import { ALCClient } from '@ammora-protocol/sdk';
import type { Address, PublicClient, WalletClient } from 'viem';
import {
  GIWA_DEPLOYMENT,
  curveStatusLabel,
  explorerAddress,
  explorerTx,
  formatWeth,
  shortAddress,
  type MigrationProgress,
} from '../lib/ammora';
import {
  estimateGas,
  loadLaunches,
  sendTransaction,
  simulateTransaction,
  type PlannedTransaction,
} from '../lib/tx';
import TxPreview, { type PreviewRow } from './TxPreview';

interface GraduationPanelProps {
  publicClient: PublicClient;
  walletClient: WalletClient;
  account: Address;
}

export default function GraduationPanel({
  publicClient,
  walletClient,
  account,
}: GraduationPanelProps) {
  const launches = loadLaunches();
  const [curve, setCurve] = useState<Address | ''>(
    (launches[0]?.curve as Address | undefined) ?? '',
  );
  const [progress, setProgress] = useState<MigrationProgress | null>(null);
  const [status, setStatus] = useState<number | null>(null);
  const [canonicalPool, setCanonicalPool] = useState<Address | null>(null);
  const [preflight, setPreflight] = useState<{
    ready: boolean;
    issues: string[];
    transaction: PlannedTransaction;
    gasText: string;
  } | null>(null);
  const [simulation, setSimulation] = useState<{
    ok: boolean;
    error?: string;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [migratedTx, setMigratedTx] = useState<string | null>(null);

  function clientFor(addr: Address) {
    return new ALCClient(
      publicClient,
      addr,
      GIWA_DEPLOYMENT.contracts.configRegistry,
    );
  }

  async function load() {
    if (!curve) {
      setError('Enter a curve address first.');
      return;
    }
    setLoading(true);
    setError(null);
    setPreflight(null);
    setSimulation(null);
    try {
      const client = clientFor(curve);
      const [p, s] = await Promise.all([
        client.getMigrationProgress(),
        client.getState(),
      ]);
      setProgress(p);
      setStatus(s.status);
      setCanonicalPool(
        s.canonicalPool === '0x0000000000000000000000000000000000000000'
          ? null
          : s.canonicalPool,
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setProgress(null);
      setStatus(null);
    } finally {
      setLoading(false);
    }
  }

  async function handlePreflight() {
    if (!curve) return;
    setError(null);
    setBusy(true);
    try {
      const client = clientFor(curve);
      const pf = await client.getMigrationPreflight();
      const tx: PlannedTransaction = {
        to: pf.transaction.to,
        data: pf.transaction.data,
        value: 0n,
      };
      const gas = await estimateGas(publicClient, account, tx);
      const sim = await simulateTransaction(publicClient, account, tx);
      setSimulation(sim);
      setPreflight({
        ready: pf.ready,
        issues: pf.issues,
        transaction: tx,
        gasText: gas ? `~${gas.toString()} gas` : 'estimate unavailable',
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function handleMigrate() {
    if (!preflight || !curve) return;
    setError(null);
    setBusy(true);
    try {
      const hash = await sendTransaction(
        walletClient,
        publicClient,
        account,
        preflight.transaction,
      );
      setMigratedTx(hash);
      setPreflight(null);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  const progressPct =
    progress !== null ? (progress.progressBps / 100).toFixed(2) : null;

  const rows: PreviewRow[] = preflight
    ? [
        {
          label: 'Operation',
          value: 'Migrate curve → graduated pool (Ammora Router Liquidity)',
        },
        {
          label: 'Progress',
          value: `${progressPct ?? '?'}% (${progress ? formatWeth(progress.current) : '?'} / ${progress ? formatWeth(progress.target) : '?'} WETH)`,
        },
        {
          label: 'Ready',
          value: preflight.ready ? 'Yes' : 'No — see issues',
        },
        { label: 'Gas', value: preflight.gasText },
      ]
    : [];

  return (
    <section className="card">
      <h2>4 · Graduation</h2>
      <p className="muted">
        When a curve reaches its migration threshold it becomes
        ReadyToMigrate. Migration is a separate transaction that creates the
        graduated pool and LP positions. After migration, trading moves from
        the curve to the canonical pool.
      </p>

      <div className="form">
        <label>
          Curve address
          <input
            value={curve}
            onChange={(e) => setCurve(e.target.value as Address | '')}
            placeholder="0x…"
          />
        </label>
        {launches.length > 0 && (
          <label>
            Or pick one of your launches
            <select
              value={curve}
              onChange={(e) => setCurve(e.target.value as Address | '')}
            >
              <option value="">—</option>
              {launches.map((l) => (
                <option key={l.curve} value={l.curve}>
                  {l.name} ({l.symbol}) — {shortAddress(l.curve)}
                </option>
              ))}
            </select>
          </label>
        )}
        <button type="button" disabled={!curve || loading} onClick={() => void load()}>
          {loading ? 'Loading…' : 'Check graduation'}
        </button>
      </div>

      {error && <p className="err">{error}</p>}

      {progress && status !== null && (
        <div className="statebox">
          <h3>
            Status: {curveStatusLabel(status)} — {progressPct}% to graduation
          </h3>
          <div
            className="progressbar"
            role="progressbar"
            aria-valuenow={progress.progressBps / 100}
            aria-valuemin={0}
            aria-valuemax={100}
          >
            <div
              className="progressbar-fill"
              style={{ width: `${Math.min(100, progress.progressBps / 100)}%` }}
            />
          </div>
          <dl className="rows">
            <div className="row">
              <dt>Current</dt>
              <dd>{formatWeth(progress.current)} WETH</dd>
            </div>
            <div className="row">
              <dt>Target</dt>
              <dd>{formatWeth(progress.target)} WETH</dd>
            </div>
            <div className="row">
              <dt>Ready to migrate</dt>
              <dd>{progress.ready ? 'Yes' : 'Not yet'}</dd>
            </div>
            <div className="row">
              <dt>Uses quote threshold</dt>
              <dd>{progress.usesQuoteThreshold ? 'Yes' : 'No'}</dd>
            </div>
          </dl>

          {status === 3 && canonicalPool && (
            <div className="done">
              <h3>🎓 Migrated!</h3>
              <p>
                Canonical pool:{' '}
                <a
                  href={explorerAddress(canonicalPool)}
                  target="_blank"
                  rel="noreferrer"
                >
                  {shortAddress(canonicalPool)}
                </a>
              </p>
              <p className="muted">
                Trading now happens on this pool, not the curve. LP positions
                (Manager NFTs) were minted to Creator/Partner per the Config
                — check the migration receipt for the NFT IDs.
              </p>
            </div>
          )}

          {status === 2 && (
            <>
              <button
                type="button"
                className="primary"
                disabled={busy}
                onClick={() => void handlePreflight()}
              >
                {busy ? 'Checking…' : 'Run migration preflight'}
              </button>
              <p className="muted small">
                The preflight re-checks readiness and builds the migration
                transaction — nothing is sent until you confirm the preview.
              </p>
            </>
          )}
          {status !== 2 && status !== 3 && (
            <p className="muted">
              Not ready yet. Keep trading on the curve — the final buy that
              reaches the threshold flips the curve to ReadyToMigrate.
            </p>
          )}
        </div>
      )}

      {preflight && (
        <TxPreview
          title="Preview — migration transaction"
          intro={
            preflight.ready
              ? 'The curve is ready. This transaction migrates liquidity to the graduated pool.'
              : 'The preflight reports issues below. Do not migrate until they are resolved.'
          }
          rows={rows}
          transaction={preflight.transaction}
          approvals={[]}
          gasBudgetText={preflight.gasText}
          simulation={simulation}
          busy={busy}
          confirmLabel="Confirm & sign migration"
          error={null}
          onConfirm={() => void handleMigrate()}
          onCancel={() => setPreflight(null)}
        />
      )}

      {preflight && preflight.issues.length > 0 && (
        <div className="warn">
          <strong>Preflight issues:</strong>
          <ul>
            {preflight.issues.map((i, idx) => (
              <li key={idx}>{i}</li>
            ))}
          </ul>
        </div>
      )}

      {migratedTx && (
        <p className="ok">
          Migration sent:{' '}
          <a href={explorerTx(migratedTx)} target="_blank" rel="noreferrer">
            {shortAddress(migratedTx)}
          </a>
        </p>
      )}
    </section>
  );
}
