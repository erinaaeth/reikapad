import { useState } from 'react';
import type { Address } from 'viem';
import {
  explorerAddress,
  formatWeth,
  shortAddress,
} from '../lib/ammora';
import type {
  ApprovalRequirementView,
  PlannedTransaction,
} from '../lib/tx';

export interface PreviewRow {
  label: string;
  value: string;
}

interface TxPreviewProps {
  title: string;
  intro: string;
  rows: PreviewRow[];
  transaction: PlannedTransaction;
  approvals: readonly ApprovalRequirementView[];
  gasBudgetText?: string;
  simulation: { ok: boolean; error?: string } | null;
  busy: boolean;
  confirmLabel: string;
  error: string | null;
  onConfirm: () => void;
  onCancel: () => void;
}

export default function TxPreview({
  title,
  intro,
  rows,
  transaction,
  approvals,
  gasBudgetText,
  simulation,
  busy,
  confirmLabel,
  error,
  onConfirm,
  onCancel,
}: TxPreviewProps) {
  const [showData, setShowData] = useState(false);
  return (
    <div className="preview">
      <h3>{title}</h3>
      <p className="muted">{intro}</p>

      <dl className="rows">
        {rows.map((r) => (
          <div className="row" key={r.label}>
            <dt>{r.label}</dt>
            <dd>{r.value}</dd>
          </div>
        ))}
      </dl>

      <div className="txbox">
        <div className="row">
          <span className="muted">To (contract)</span>
          <a
            href={explorerAddress(transaction.to)}
            target="_blank"
            rel="noreferrer"
          >
            {shortAddress(transaction.to)}
          </a>
        </div>
        <div className="row">
          <span className="muted">ETH value</span>
          <span>
            {formatWeth(transaction.value ?? 0n)} ETH
            {transaction.value === undefined || transaction.value === 0n
              ? ' (0)'
              : ''}
          </span>
        </div>
        {gasBudgetText && (
          <div className="row">
            <span className="muted">Gas budget</span>
            <span>{gasBudgetText}</span>
          </div>
        )}
        <button
          type="button"
          className="linklike"
          onClick={() => setShowData((v) => !v)}
        >
          {showData ? 'Hide calldata' : 'Show calldata'}
        </button>
        {showData && <code className="calldata">{transaction.data}</code>}
      </div>

      {approvals.length > 0 && (
        <div className="approvals">
          <strong>ERC-20 approvals needed first:</strong>
          <ul>
            {approvals.map((a, i) => (
              <li key={i}>
                Approve{' '}
                <a
                  href={explorerAddress(a.token)}
                  target="_blank"
                  rel="noreferrer"
                >
                  {shortAddress(a.token)}
                </a>{' '}
                → spender{' '}
                <a
                  href={explorerAddress(a.spender)}
                  target="_blank"
                  rel="noreferrer"
                >
                  {shortAddress(a.spender)}
                </a>{' '}
                for {formatWeth(a.amount)} (raw {a.amount.toString()})
              </li>
            ))}
          </ul>
          <p className="muted">
            Approvals are separate transactions. After the approval receipt,
            re-plan at a fresh block before the main transaction.
          </p>
        </div>
      )}

      {simulation && (
        <p className={simulation.ok ? 'ok' : 'err'}>
          Simulation:{' '}
          {simulation.ok
            ? 'OK — the call does not revert at the current block.'
            : `FAILED — ${simulation.error ?? 'reverted'}`}
        </p>
      )}

      {error && <p className="err">{error}</p>}

      <div className="actions">
        <button
          type="button"
          className="primary"
          disabled={busy || (simulation !== null && !simulation.ok)}
          onClick={onConfirm}
        >
          {busy ? 'Working…' : confirmLabel}
        </button>
        <button type="button" disabled={busy} onClick={onCancel}>
          Cancel
        </button>
      </div>
      <p className="muted small">
        Nothing is sent until you press “{confirmLabel}”. Your wallet will
        ask you to sign — review the details there too.
      </p>
    </div>
  );
}

export type { Address };
