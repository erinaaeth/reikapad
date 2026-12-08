import { useState } from 'react';
import type { Address, PublicClient, WalletClient } from 'viem';
import {
  DEFAULT_CREATOR_SHARE_BPS,
  PREFERRED_FEE_BPS,
  bpsToPercent,
  buildConfigFromTemplate,
  explorerAddress,
  explorerTx,
  formatWeth,
  parseWeth,
  planExistingConfigLaunch,
  planNewConfigLaunch,
  shortAddress,
  type ConfigPreset,
} from '../lib/ammora';
import {
  saveLaunch,
  sendTransaction,
  simulateTransaction,
  type ApprovalRequirementView,
  type PlannedTransaction,
} from '../lib/tx';
import TxPreview, { type PreviewRow } from './TxPreview';

type PlanStatus = 'APPROVAL_REQUIRED' | 'READY';

interface NormalizedPlan {
  status: PlanStatus;
  transaction: PlannedTransaction;
  estimatedGasUnits: bigint;
  maxFeePerGasNativeRaw: bigint;
  totalQuoteAmountRaw: bigint;
  expectedConfigId: bigint | null;
  predictedToken: Address | null;
  predictedCurve: Address | null;
  approvals: ApprovalRequirementView[];
  asOfBlock: bigint;
}

interface LaunchFormProps {
  publicClient: PublicClient;
  walletClient: WalletClient;
  account: Address;
  preset: ConfigPreset | null;
  onLaunched: () => void;
}

export default function LaunchForm({
  publicClient,
  walletClient,
  account,
  preset,
  onLaunched,
}: LaunchFormProps) {
  const [mode, setMode] = useState<'existing' | 'new'>('existing');
  const [name, setName] = useState('ReikaPad');
  const [symbol, setSymbol] = useState('RKP');
  const [metadataURI, setMetadataURI] = useState('');
  const [tokenDecimals, setTokenDecimals] = useState('9');
  const [firstBuyWeth, setFirstBuyWeth] = useState('0.001');
  const [minBaseOut, setMinBaseOut] = useState('0');
  const [cliffFeeBps, setCliffFeeBps] = useState(
    String(PREFERRED_FEE_BPS),
  );
  const [creatorShare, setCreatorShare] = useState(
    String(DEFAULT_CREATOR_SHARE_BPS),
  );
  const [partnerRecipient, setPartnerRecipient] = useState(account);
  const [liquidityPartner, setLiquidityPartner] = useState(account);
  const [leftoverReceiver, setLeftoverReceiver] = useState(account);

  const [plan, setPlan] = useState<NormalizedPlan | null>(null);
  const [phase, setPhase] = useState<
    'idle' | 'planning' | 'preview' | 'done'
  >('idle');
  const [sending, setSending] = useState(false);
  const [simulation, setSimulation] = useState<{
    ok: boolean;
    error?: string;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [doneInfo, setDoneInfo] = useState<{
    txHash: string;
    token: Address | null;
    curve: Address | null;
    configId: bigint | null;
  } | null>(null);

  const feeWarning =
    preset !== null &&
    mode === 'existing' &&
    preset.cliffFeeBps !== PREFERRED_FEE_BPS;

  function normalizePlan(raw: {
    status: PlanStatus;
    transaction: { to: Address; data: `0x${string}`; value?: bigint };
    estimatedGasUnits: bigint;
    maxFeePerGasNativeRaw: bigint;
    totalQuoteAmountRaw: bigint;
    asOfBlock: bigint;
    approvalRequirements: readonly {
      token: Address;
      spender: Address;
      exactAmountRaw: bigint;
    }[];
    expectedConfigId?: bigint;
    simulatedConfigId?: bigint;
    predictedToken?: Address;
    predictedCurve?: Address;
    configId?: bigint;
  }): NormalizedPlan {
    return {
      status: raw.status,
      transaction: {
        to: raw.transaction.to,
        data: raw.transaction.data,
        value: raw.transaction.value,
      },
      estimatedGasUnits: raw.estimatedGasUnits,
      maxFeePerGasNativeRaw: raw.maxFeePerGasNativeRaw,
      totalQuoteAmountRaw: raw.totalQuoteAmountRaw,
      expectedConfigId:
        raw.expectedConfigId ?? raw.simulatedConfigId ?? raw.configId ?? null,
      predictedToken: raw.predictedToken ?? null,
      predictedCurve: raw.predictedCurve ?? null,
      approvals: raw.approvalRequirements.map((a) => ({
        token: a.token,
        spender: a.spender,
        amount: a.exactAmountRaw,
      })),
      asOfBlock: raw.asOfBlock,
    };
  }

  async function buildPlan(): Promise<NormalizedPlan> {
    if (!preset) throw new Error('Pick a fee preset (Config) first.');
    if (!name.trim() || !symbol.trim())
      throw new Error('Token name and symbol are required.');
    if (!metadataURI.trim())
      throw new Error(
        'A metadata URI is required (https:// or ipfs:// link to the token JSON).',
      );
    const decimals = Number(tokenDecimals);
    if (!Number.isInteger(decimals) || decimals < 0 || decimals > 18)
      throw new Error('Token decimals must be an integer 0–18.');
    const firstBuyRaw = parseWeth(firstBuyWeth);
    if (firstBuyRaw <= 0n)
      throw new Error('First buy must be more than 0 WETH.');
    let minOut: bigint;
    try {
      minOut = BigInt(minBaseOut.trim() === '' ? '0' : minBaseOut.trim());
    } catch {
      throw new Error('Minimum base out must be a raw integer.');
    }
    if (minOut < 0n) throw new Error('Minimum base out cannot be negative.');

    if (mode === 'existing') {
      const raw = await planExistingConfigLaunch(publicClient, {
        account,
        configId: preset.configId,
        expectedConfigHash: preset.configHash as `0x${string}`,
        name: name.trim(),
        symbol: symbol.trim().toUpperCase(),
        metadataURI: metadataURI.trim(),
        creatorMetadataURI: metadataURI.trim(),
        tokenDecimals: decimals,
        firstBuyWethRaw: firstBuyRaw,
        minBaseOutRaw: minOut,
      });
      return normalizePlan(raw);
    }

    const feeBps = Number(cliffFeeBps);
    if (!Number.isInteger(feeBps) || feeBps < 0 || feeBps > 10000)
      throw new Error('Cliff fee must be an integer 0–10000 bps.');
    const share = Number(creatorShare);
    if (!Number.isInteger(share) || share < 0 || share > 10000)
      throw new Error('Creator share must be an integer 0–10000 bps.');
    const { config, segments } = buildConfigFromTemplate(preset, {
      partnerRecipient,
      liquidityPartner,
      leftoverReceiver,
      cliffFeeBps: feeBps,
      creatorShareOfNonProtocolBps: share,
    });
    const raw = await planNewConfigLaunch(publicClient, {
      account,
      config,
      segments,
      name: name.trim(),
      symbol: symbol.trim().toUpperCase(),
      metadataURI: metadataURI.trim(),
      creatorMetadataURI: metadataURI.trim(),
      tokenDecimals: decimals,
      firstBuyWethRaw: firstBuyRaw,
      minBaseOutRaw: minOut,
    });
    return normalizePlan(raw);
  }

  async function handlePlan() {
    setError(null);
    setSimulation(null);
    setPlan(null);
    setDoneInfo(null);
    setPhase('planning');
    try {
      const p = await buildPlan();
      setPlan(p);
      const sim = await simulateTransaction(publicClient, account, p.transaction);
      setSimulation(sim);
      setPhase('preview');
    } catch (e) {
      setError(
        e instanceof Error ? e.message : String(e),
      );
      setPhase('idle');
    }
  }

  async function handleConfirm() {
    if (!plan) return;
    setError(null);
    setSending(true);
    try {
      const hash = await sendTransaction(
        walletClient,
        publicClient,
        account,
        plan.transaction,
      );
      if (plan.status === 'APPROVAL_REQUIRED') {
        // Approval confirmed — re-plan the main transaction at a fresh block.
        setPhase('planning');
        const fresh = await buildPlan();
        setPlan(fresh);
        const sim = await simulateTransaction(
          publicClient,
          account,
          fresh.transaction,
        );
        setSimulation(sim);
        setPhase('preview');
        return;
      }
      // READY plan executed: Config + token + first buy in one transaction.
      if (plan.predictedToken && plan.predictedCurve) {
        saveLaunch({
          name: name.trim(),
          symbol: symbol.trim().toUpperCase(),
          token: plan.predictedToken,
          curve: plan.predictedCurve,
          configId: (plan.expectedConfigId ?? 0n).toString(),
          txHash: hash,
          createdAt: Date.now(),
        });
      }
      setDoneInfo({
        txHash: hash,
        token: plan.predictedToken,
        curve: plan.predictedCurve,
        configId: plan.expectedConfigId,
      });
      setPhase('done');
      onLaunched();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setPhase('preview');
    } finally {
      setSending(false);
    }
  }

  const gasBudgetText = plan
    ? `~${plan.estimatedGasUnits.toString()} gas × ${formatWeth(plan.maxFeePerGasNativeRaw)} ETH max fee/gas`
    : undefined;

  const rows: PreviewRow[] = plan
    ? [
        {
          label: 'Operation',
          value:
            plan.status === 'APPROVAL_REQUIRED'
              ? 'ERC-20 approval only (no Config/token exists yet)'
              : mode === 'existing'
                ? 'Create token + ALC curve + first buy (existing Config)'
                : 'Create Config + token + ALC curve + first buy (one tx)',
        },
        {
          label: 'Token',
          value: `${name.trim()} (${symbol.trim().toUpperCase()})`,
        },
        {
          label: 'Config',
          value:
            mode === 'existing'
              ? `#${preset?.configId.toString()} (preset, ${bpsToPercent(preset?.cliffFeeBps ?? 0)} fee)`
              : `new Config from template #${preset?.configId.toString()} — fee ${bpsToPercent(Number(cliffFeeBps))}`,
        },
        {
          label: 'First buy',
          value: `${firstBuyWeth} WETH (total quote ${formatWeth(plan.totalQuoteAmountRaw)} WETH)`,
        },
        {
          label: 'Predicted token',
          value: plan.predictedToken
            ? shortAddress(plan.predictedToken)
            : '— (shown after approval)',
        },
        {
          label: 'Predicted curve',
          value: plan.predictedCurve
            ? shortAddress(plan.predictedCurve)
            : '— (shown after approval)',
        },
        { label: 'Planned at block', value: plan.asOfBlock.toString() },
      ]
    : [];

  return (
    <section className="card">
      <h2>2 · Launch a token</h2>
      <p className="muted">
        Creates the token and its bonding curve on GIWA Sepolia. Two paths:
        use an <strong>existing Config preset</strong> (recommended — only
        supported fees), or create a <strong>new Config</strong> by copying a
        preset&apos;s economics with your own recipients, trade fee and
        Creator share. The SDK plans everything first; you confirm before
        anything is signed.
      </p>

      <div className="tabs small">
        <button
          type="button"
          className={mode === 'existing' ? 'active' : ''}
          onClick={() => setMode('existing')}
        >
          Existing Config (recommended)
        </button>
        <button
          type="button"
          className={mode === 'new' ? 'active' : ''}
          onClick={() => setMode('new')}
        >
          New Config (advanced)
        </button>
      </div>

      {!preset && (
        <p className="err">
          Pick a fee preset in section 1 first — the launch needs a Config.
        </p>
      )}

      <div className="form">
        <label>
          Token name
          <input value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label>
          Symbol
          <input value={symbol} onChange={(e) => setSymbol(e.target.value)} />
        </label>
        <label>
          Metadata URI (https:// or ipfs://)
          <input
            value={metadataURI}
            onChange={(e) => setMetadataURI(e.target.value)}
            placeholder="https://your-site.com/token.json"
          />
        </label>
        <label>
          Token decimals
          <input
            value={tokenDecimals}
            onChange={(e) => setTokenDecimals(e.target.value)}
            inputMode="numeric"
          />
        </label>
        <label>
          First buy (WETH)
          <input
            value={firstBuyWeth}
            onChange={(e) => setFirstBuyWeth(e.target.value)}
            inputMode="decimal"
          />
        </label>
        <label>
          Minimum tokens out (raw integer, 0 = no minimum)
          <input
            value={minBaseOut}
            onChange={(e) => setMinBaseOut(e.target.value)}
            inputMode="numeric"
          />
          <span className="muted small">
            0 means no slippage protection. Set a minimum for real use — the
            SDK simulates the plan at a fresh block before you sign.
          </span>
        </label>

        {mode === 'new' && (
          <>
            <label>
              Starting trade fee — cliff fee (bps, 150 = 1.5%)
              <input
                value={cliffFeeBps}
                onChange={(e) => setCliffFeeBps(e.target.value)}
                inputMode="numeric"
              />
            </label>
            <label>
              Creator share of non-protocol fees (bps, 7000 = 70%)
              <input
                value={creatorShare}
                onChange={(e) => setCreatorShare(e.target.value)}
                inputMode="numeric"
              />
            </label>
            <label>
              Partner fee recipient
              <input
                value={partnerRecipient}
                onChange={(e) =>
                  setPartnerRecipient(e.target.value as Address)
                }
              />
            </label>
            <label>
              Partner LP recipient
              <input
                value={liquidityPartner}
                onChange={(e) =>
                  setLiquidityPartner(e.target.value as Address)
                }
              />
            </label>
            <label>
              Leftover receiver
              <input
                value={leftoverReceiver}
                onChange={(e) =>
                  setLeftoverReceiver(e.target.value as Address)
                }
              />
            </label>
            <p className="muted small">
              Sale supply, graduation thresholds, LP ratios, locks and vesting
              are inherited from template #{preset?.configId.toString()} — the
              guide is explicit that replacing addresses does not redesign
              economics. The SDK validates the new Config at preview time.
            </p>
          </>
        )}
      </div>

      {feeWarning && (
        <p className="warn">
          Note: preset #{preset?.configId.toString()} charges{' '}
          {bpsToPercent(preset?.cliffFeeBps ?? 0)} — not your preferred{' '}
          {bpsToPercent(PREFERRED_FEE_BPS)}. The launch will use the
          preset&apos;s fee. To use {bpsToPercent(PREFERRED_FEE_BPS)}, pick a
          preset with that fee, or use “New Config” and set the fee to 150
          bps (validated at preview).
        </p>
      )}

      {phase !== 'done' && (
        <button
          type="button"
          className="primary"
          disabled={!preset || phase === 'planning'}
          onClick={() => void handlePlan()}
        >
          {phase === 'planning' ? 'Planning…' : 'Plan launch (preview only)'}
        </button>
      )}

      {error && <p className="err">{error}</p>}

      {phase === 'preview' && plan && (
        <TxPreview
          title={
            plan.status === 'APPROVAL_REQUIRED'
              ? 'Preview — WETH approval'
              : 'Preview — launch transaction'
          }
          intro={
            plan.status === 'APPROVAL_REQUIRED'
              ? 'The first buy needs a WETH approval for the first-buy executor. This sends ONLY the approval. After its receipt you will re-plan and confirm the launch itself.'
              : 'Review everything below. This single transaction creates the Config (new-Config path), the token, its bonding curve, and executes the first buy.'
          }
          rows={rows}
          transaction={plan.transaction}
          approvals={plan.approvals}
          gasBudgetText={gasBudgetText}
          simulation={simulation}
          busy={sending}
          confirmLabel={
            plan.status === 'APPROVAL_REQUIRED'
              ? 'Confirm & sign approval'
              : 'Confirm & sign launch'
          }
          error={null}
          onConfirm={() => void handleConfirm()}
          onCancel={() => {
            setPlan(null);
            setPhase('idle');
          }}
        />
      )}

      {phase === 'done' && doneInfo && (
        <div className="done">
          <h3>✅ Launched!</h3>
          <p>
            Transaction:{' '}
            <a href={explorerTx(doneInfo.txHash)} target="_blank" rel="noreferrer">
              {shortAddress(doneInfo.txHash)}
            </a>
          </p>
          {doneInfo.token && (
            <p>
              Token:{' '}
              <a
                href={explorerAddress(doneInfo.token)}
                target="_blank"
                rel="noreferrer"
              >
                {shortAddress(doneInfo.token)}
              </a>
            </p>
          )}
          {doneInfo.curve && (
            <p>
              Curve:{' '}
              <a
                href={explorerAddress(doneInfo.curve)}
                target="_blank"
                rel="noreferrer"
              >
                {shortAddress(doneInfo.curve)}
              </a>
            </p>
          )}
          <p className="muted">
            Saved to your launches (this browser). Verify the receipt on the
            explorer, then use the Trade tab with the curve address. Note:
            new curves need Ammora&apos;s registration worker (up to ~10+ min
            timelock) before aggregation routing — direct curve trades work
            right away.
          </p>
          <button
            type="button"
            onClick={() => {
              setPhase('idle');
              setPlan(null);
              setDoneInfo(null);
            }}
          >
            Launch another
          </button>
        </div>
      )}
    </section>
  );
}
