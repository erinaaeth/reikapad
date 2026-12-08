import { useState } from 'react';
import { ALCClient } from '@ammora-protocol/sdk';
import type { Address, PublicClient, WalletClient } from 'viem';
import { encodeFunctionData, erc20Abi } from 'viem';
import {
  GIWA_DEPLOYMENT,
  bpsToPercent,
  curveStatusLabel,
  explorerAddress,
  explorerTx,
  formatToken,
  formatWeth,
  parseToken,
  parseWeth,
  readTokenMeta,
  shortAddress,
  type CurveState,
  type TokenMeta,
} from '../lib/ammora';
import {
  estimateGas,
  loadLaunches,
  sendTransaction,
  simulateTransaction,
  type ApprovalRequirementView,
  type PlannedTransaction,
} from '../lib/tx';
import TxPreview, { type PreviewRow } from './TxPreview';

interface TradePanelProps {
  publicClient: PublicClient;
  walletClient: WalletClient;
  account: Address;
  presetCurve: Address | null;
}

interface QuoteView {
  fee: bigint;
  amountIn: bigint;
  amountOut: bigint;
  amountLeft: bigint;
}

export default function TradePanel({
  publicClient,
  walletClient,
  account,
  presetCurve,
}: TradePanelProps) {
  const launches = loadLaunches();
  const [curve, setCurve] = useState<Address | ''>(
    presetCurve ?? (launches[0]?.curve as Address | undefined) ?? '',
  );
  const [state, setState] = useState<CurveState | null>(null);
  const [meta, setMeta] = useState<TokenMeta | null>(null);
  const [loading, setLoading] = useState(false);
  const [direction, setDirection] = useState<'buy' | 'sell'>('buy');
  const [amount, setAmount] = useState('0.01');
  const [slippageBps, setSlippageBps] = useState('100');
  const [quote, setQuote] = useState<QuoteView | null>(null);
  const [plan, setPlan] = useState<{
    transaction: PlannedTransaction;
    approvals: ApprovalRequirementView[];
    minimumAmountOut: bigint;
    fee: bigint;
    amountOut: bigint;
    amountIn: bigint;
    gasText: string;
  } | null>(null);
  const [simulation, setSimulation] = useState<{
    ok: boolean;
    error?: string;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [lastTx, setLastTx] = useState<string | null>(null);

  function clientFor(addr: Address) {
    return new ALCClient(
      publicClient,
      addr,
      GIWA_DEPLOYMENT.contracts.configRegistry,
    );
  }

  async function loadState() {
    if (!curve) {
      setError('Enter a curve address first.');
      return;
    }
    setLoading(true);
    setError(null);
    setQuote(null);
    setPlan(null);
    try {
      const client = clientFor(curve);
      const s = await client.getState();
      setState(s);
      // getState() does not return name/symbol/decimals — read them
      // from the base token contract.
      const m = await readTokenMeta(publicClient, s.baseToken);
      setMeta(m);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setState(null);
      setMeta(null);
    } finally {
      setLoading(false);
    }
  }

  async function handleQuote() {
    if (!state || !curve) return;
    setError(null);
    setQuote(null);
    try {
      const client = clientFor(curve);
      if (direction === 'buy') {
        const amountIn = parseWeth(amount);
        if (amountIn <= 0n) throw new Error('Amount must be > 0 WETH.');
        // baseForQuote=false: input is the quote token (WETH) → buy base.
        const q = await client.quoteExactInput(amountIn, false);
        setQuote(q);
      } else {
        const amountIn = parseToken(amount, meta?.decimals ?? 9);
        if (amountIn <= 0n) throw new Error('Amount must be > 0 tokens.');
        // baseForQuote=true: input is the base token → sell base for WETH.
        const q = await client.quoteExactInput(amountIn, true);
        setQuote(q);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  async function handlePlan() {
    if (!state || !curve || !quote) return;
    setError(null);
    setBusy(true);
    try {
      const client = clientFor(curve);
      const slippage = Number(slippageBps);
      if (!Number.isInteger(slippage) || slippage < 0 || slippage > 5000)
        throw new Error('Slippage must be an integer 0–5000 bps.');
      const deadline = BigInt(Math.floor(Date.now() / 1000) + 1200);
      const params = {
        includedAmountIn: quote.amountIn,
        baseForQuote: direction === 'sell',
        allowPartialFill: false,
        slippageBps: slippage,
        recipient: account,
        deadline,
      };
      const p = await client.planSwapExactInput(params);
      const tx: PlannedTransaction = {
        to: p.transaction.to,
        data: p.transaction.data,
        value: 0n,
      };
      const gas = await estimateGas(publicClient, account, tx);
      const sim = await simulateTransaction(publicClient, account, tx);
      setSimulation(sim);
      setPlan({
        transaction: tx,
        approvals: p.approvalRequirements.map((a) => ({
          token: a.token as Address,
          spender: a.spender as Address,
          amount: a.amount,
        })),
        minimumAmountOut: p.quote.minimumAmountOut,
        fee: p.quote.fee,
        amountOut: p.quote.amountOut,
        amountIn: p.quote.amountIn,
        gasText: gas ? `~${gas.toString()} gas` : 'estimate unavailable',
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirm() {
    if (!plan || !curve) return;
    setError(null);
    setBusy(true);
    try {
      // Approvals first (separate transactions), then the swap.
      for (const a of plan.approvals) {
        // Check current allowance; only approve when needed.
        const current = (await publicClient.readContract({
          address: a.token,
          abi: erc20Abi,
          functionName: 'allowance',
          args: [account, a.spender],
        })) as bigint;
        if (current >= a.amount) continue;
        const data = encodeFunctionData({
          abi: erc20Abi,
          functionName: 'approve',
          args: [a.spender, a.amount],
        });
        await sendTransaction(walletClient, publicClient, account, {
          to: a.token,
          data,
          value: 0n,
        });
      }
      const hash = await sendTransaction(
        walletClient,
        publicClient,
        account,
        plan.transaction,
      );
      setLastTx(hash);
      setPlan(null);
      setQuote(null);
      await loadState();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  const decimals = meta?.decimals ?? 9;
  const symbol = meta?.symbol ?? 'tokens';
  const rows: PreviewRow[] = plan
    ? [
        {
          label: 'Operation',
          value:
            direction === 'buy'
              ? `Buy ${symbol} with WETH`
              : `Sell ${symbol} for WETH`,
        },
        {
          label: 'You pay',
          value:
            direction === 'buy'
              ? `${formatWeth(plan.amountIn)} WETH`
              : `${formatToken(plan.amountIn, decimals)} ${symbol}`,
        },
        {
          label: 'You receive (est.)',
          value:
            direction === 'buy'
              ? `${formatToken(plan.amountOut, decimals)} ${symbol}`
              : `${formatWeth(plan.amountOut)} WETH`,
        },
        {
          label: 'Minimum out (slippage protected)',
          value:
            direction === 'buy'
              ? `${formatToken(plan.minimumAmountOut, decimals)} ${symbol}`
              : `${formatWeth(plan.minimumAmountOut)} WETH`,
        },
        {
          label: 'Curve fee (in output units)',
          value:
            direction === 'buy'
              ? `${formatToken(plan.fee, decimals)} ${symbol}`
              : `${formatWeth(plan.fee)} WETH`,
        },
        { label: 'Gas', value: plan.gasText },
      ]
    : [];

  return (
    <section className="card">
      <h2>3 · Trade on the bonding curve</h2>
      <p className="muted">
        Buy with WETH or sell tokens on an ALC curve. Every quote and plan is
        shown before you sign. Note: on GIWA, gas is native ETH but trading
        uses WETH — they are separate balances.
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
        <button type="button" disabled={!curve || loading} onClick={() => void loadState()}>
          {loading ? 'Loading…' : 'Load curve'}
        </button>
      </div>

      {error && <p className="err">{error}</p>}

      {state && (
        <div className="statebox">
          <h3>
            {meta ? `${meta.name} (${meta.symbol})` : 'Curve'} —{' '}
            {curveStatusLabel(state.status)}
          </h3>
          <dl className="rows">
            <div className="row">
              <dt>Token</dt>
              <dd>
                <a
                  href={explorerAddress(state.baseToken)}
                  target="_blank"
                  rel="noreferrer"
                >
                  {shortAddress(state.baseToken)}
                </a>
              </dd>
            </div>
            <div className="row">
              <dt>Current trade fee</dt>
              <dd>{bpsToPercent(state.currentFeeBps)}</dd>
            </div>
            <div className="row">
              <dt>Base reserve</dt>
              <dd>
                {formatToken(state.baseReserve, decimals)} {symbol}
              </dd>
            </div>
            <div className="row">
              <dt>Quote reserve</dt>
              <dd>{formatWeth(state.quoteReserve)} WETH</dd>
            </div>
            <div className="row">
              <dt>Graduation threshold</dt>
              <dd>
                {formatWeth(state.migrationQuoteThreshold)} WETH
                {state.migrationBaseThreshold !== 0n &&
                  ` + ${state.migrationBaseThreshold.toString()} base`}
              </dd>
            </div>
            <div className="row">
              <dt>Creator</dt>
              <dd>{shortAddress(state.creator)}</dd>
            </div>
          </dl>

          {state.status === 3 && (
            <p className="warn">
              This curve is Migrated — trade on the graduated pool instead
              (see the Graduation tab).
            </p>
          )}

          <div className="tabs small">
            <button
              type="button"
              className={direction === 'buy' ? 'active' : ''}
              onClick={() => {
                setDirection('buy');
                setQuote(null);
                setPlan(null);
              }}
            >
              Buy with WETH
            </button>
            <button
              type="button"
              className={direction === 'sell' ? 'active' : ''}
              onClick={() => {
                setDirection('sell');
                setQuote(null);
                setPlan(null);
              }}
            >
              Sell tokens
            </button>
          </div>

          <div className="form">
            <label>
              {direction === 'buy' ? 'WETH to spend' : `Tokens to sell`}
              <input
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                inputMode="decimal"
              />
            </label>
            <label>
              Slippage (bps, 100 = 1%)
              <input
                value={slippageBps}
                onChange={(e) => setSlippageBps(e.target.value)}
                inputMode="numeric"
              />
            </label>
            <button
              type="button"
              disabled={state.status !== 1 && state.status !== 2}
              onClick={() => void handleQuote()}
            >
              Get live quote
            </button>
          </div>

          {quote && (
            <div className="quotebox">
              <strong>Live quote:</strong>{' '}
              {direction === 'buy' ? (
                <>
                  pay {formatWeth(quote.amountIn)} WETH → receive ~{' '}
                  {formatToken(quote.amountOut, decimals)} {symbol} (fee{' '}
                  {formatToken(quote.fee, decimals)} {symbol})
                </>
              ) : (
                <>
                  pay {formatToken(quote.amountIn, decimals)} {symbol} →{' '}
                  receive ~ {formatWeth(quote.amountOut)} WETH (fee{' '}
                  {formatWeth(quote.fee)} WETH)
                </>
              )}
              {quote.amountLeft > 0n && (
                <p className="warn">
                  Partial fill: {direction === 'buy'
                    ? `${formatWeth(quote.amountLeft)} WETH`
                    : `${formatToken(quote.amountLeft, decimals)} ${symbol}`}{' '}
                  would be left unfilled — the plan uses allowPartialFill:
                  false, so it will fail rather than partially fill.
                </p>
              )}
              <br />
              <button
                type="button"
                className="primary"
                disabled={busy}
                onClick={() => void handlePlan()}
              >
                Plan swap (preview only)
              </button>
            </div>
          )}
        </div>
      )}

      {plan && (
        <TxPreview
          title="Preview — swap transaction"
          intro="Review the quote, the minimum you receive, the fee, and the full transaction. Approvals (if any) are sent as separate transactions first, only after you confirm."
          rows={rows}
          transaction={plan.transaction}
          approvals={plan.approvals}
          gasBudgetText={plan.gasText}
          simulation={simulation}
          busy={busy}
          confirmLabel="Confirm & sign swap"
          error={null}
          onConfirm={() => void handleConfirm()}
          onCancel={() => setPlan(null)}
        />
      )}

      {lastTx && (
        <p className="ok">
          Swap sent:{' '}
          <a href={explorerTx(lastTx)} target="_blank" rel="noreferrer">
            {shortAddress(lastTx)}
          </a>
        </p>
      )}
    </section>
  );
}
