import { useEffect, useState } from 'react';
import type { PublicClient } from 'viem';
import {
  PREFERRED_FEE_BPS,
  bpsToPercent,
  fetchConfigCatalog,
  formatWeth,
  type ConfigPreset,
} from '../lib/ammora';

interface ConfigCatalogProps {
  publicClient: PublicClient;
  selectedId: bigint | null;
  onSelect: (preset: ConfigPreset) => void;
}

export default function ConfigCatalog({
  publicClient,
  selectedId,
  onSelect,
}: ConfigCatalogProps) {
  const [presets, setPresets] = useState<ConfigPreset[] | null>(null);
  const [failedIds, setFailedIds] = useState<bigint[]>([]);
  const [asOfBlock, setAsOfBlock] = useState<bigint | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function load() {
    setLoading(true);
    setError(null);
    try {
      const result = await fetchConfigCatalog(publicClient);
      setPresets(result.presets);
      setFailedIds(result.failedIds);
      setAsOfBlock(result.asOfBlock);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const exactMatch = presets?.find(
    (p) => !p.quarantined && p.enabled && p.cliffFeeBps === PREFERRED_FEE_BPS,
  );

  return (
    <section className="card">
      <h2>1 · Fee presets (on-chain Config catalog)</h2>
      <p className="muted">
        These are the supported fee presets registered on GIWA Sepolia. The
        launchpad&apos;s preferred owner fee is{' '}
        <strong>{bpsToPercent(PREFERRED_FEE_BPS)}</strong> (
        {PREFERRED_FEE_BPS} bps).{' '}
        {exactMatch
          ? `Config #${exactMatch.configId} matches it exactly.`
          : `No preset charges exactly ${bpsToPercent(PREFERRED_FEE_BPS)} — pick the closest one below. Only supported presets can be used.`}
      </p>

      {loading && <p>Loading catalog from chain… (176 Configs — takes a few seconds)</p>}
      {error && (
        <p className="err">
          Could not load the catalog: {error}{' '}
          <button type="button" onClick={() => void load()}>
            Retry
          </button>
        </p>
      )}
      {presets && presets.length === 0 && (
        <p className="err">No Configs found on this Registry.</p>
      )}
      {presets && failedIds.length > 0 && (
        <p className="warn">
          {failedIds.length} Config(s) could not be read (
          {failedIds.map((id) => `#${id.toString()}`).join(', ')}) — they are
          hidden. <button type="button" onClick={() => void load()}>Retry</button>
        </p>
      )}
      {presets && asOfBlock !== null && (
        <p className="muted small">
          {presets.length} Configs read at block {asOfBlock.toString()}.
        </p>
      )}

      {presets && presets.length > 0 && (
        <table className="presets">
          <thead>
            <tr>
              <th>Config</th>
              <th>Trade fee</th>
              <th>Creator / Partner share*</th>
              <th>Graduation threshold</th>
              <th>Status</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {presets.map((p) => {
              const isMatch =
                !p.quarantined &&
                p.enabled &&
                p.cliffFeeBps === PREFERRED_FEE_BPS;
              return (
                <tr
                  key={p.configId.toString()}
                  className={
                    p.quarantined
                      ? 'quarantined'
                      : selectedId === p.configId
                        ? 'selected'
                        : ''
                  }
                >
                  <td>#{p.configId.toString()}</td>
                  <td>
                    {bpsToPercent(p.cliffFeeBps)}
                    {isMatch && (
                      <span className="badge">✓ 1.5% match</span>
                    )}
                  </td>
                  <td>
                    {bpsToPercent(p.creatorShareOfNonProtocolBps)} /{' '}
                    {bpsToPercent(p.partnerShareOfNonProtocolBps)}
                  </td>
                  <td>
                    {formatWeth(p.migrationQuoteThresholdRaw)} WETH
                    {p.migrationBaseThresholdRaw !== 0n &&
                      ` + ${p.migrationBaseThresholdRaw.toString()} base`}
                  </td>
                  <td>
                    {p.quarantined ? (
                      <span className="err">
                        ⛔ Quarantined — do not use
                      </span>
                    ) : !p.enabled ? (
                      'Disabled'
                    ) : p.graduationQualified ? (
                      'Enabled · graduation-qualified'
                    ) : (
                      'Enabled · check graduation'
                    )}
                  </td>
                  <td>
                    <button
                      type="button"
                      disabled={p.quarantined || !p.enabled}
                      onClick={() => onSelect(p)}
                    >
                      {selectedId === p.configId ? 'Selected' : 'Use'}
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      <p className="muted small">
        Config #6 is quarantined by Ammora&apos;s graduation readiness notice:
        its policy can sell all base inventory and fail migration. It is
        blocked in this app even if it shows as enabled. A
        graduation-qualified template has migrationBaseThreshold = 0.
        *Creator/Partner shares are shares of the non-protocol fee (the
        Protocol takes its fixed share first).
      </p>
    </section>
  );
}
