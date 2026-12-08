/**
 * Transaction preview + send helpers.
 *
 * Golden rule of this app: NOTHING is sent without an explicit user
 * confirmation in the UI. Every SDK plan is shown first (destination,
 * calldata, value, gas budget, approvals). The wallet only signs after
 * the user presses "Confirm & sign" on the preview.
 */
import type { Address, PublicClient, WalletClient } from 'viem';
import { GIWA_SEPOLIA } from './ammora';

export interface PlannedTransaction {
  to: Address;
  data: `0x${string}`;
  value?: bigint;
}

export interface ApprovalRequirementView {
  token: Address;
  spender: Address;
  amount: bigint;
}

/** Dry-run the transaction against the chain. Returns ok=false on revert. */
export async function simulateTransaction(
  publicClient: PublicClient,
  account: Address,
  tx: PlannedTransaction,
): Promise<{ ok: boolean; error?: string }> {
  try {
    await publicClient.call({
      account,
      to: tx.to,
      data: tx.data,
      value: tx.value ?? 0n,
    });
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function estimateGas(
  publicClient: PublicClient,
  account: Address,
  tx: PlannedTransaction,
): Promise<bigint | null> {
  try {
    return await publicClient.estimateGas({
      account,
      to: tx.to,
      data: tx.data,
      value: tx.value ?? 0n,
    });
  } catch {
    return null;
  }
}

/** Send an already-reviewed transaction. Caller must have confirmed it. */
export async function sendTransaction(
  walletClient: WalletClient,
  publicClient: PublicClient,
  account: Address,
  tx: PlannedTransaction,
): Promise<`0x${string}`> {
  const hash = await walletClient.sendTransaction({
    account,
    chain: GIWA_SEPOLIA,
    to: tx.to,
    data: tx.data,
    value: tx.value ?? 0n,
  });
  await publicClient.waitForTransactionReceipt({ hash });
  return hash;
}

/* ------------------------------------------------------------------ */
/* Local launch registry (localStorage — the user's own launches)      */
/* ------------------------------------------------------------------ */

export interface SavedLaunch {
  name: string;
  symbol: string;
  token: Address;
  curve: Address;
  configId: string;
  txHash: string;
  createdAt: number;
}

const STORAGE_KEY = 'reikapad.launches.v1';

export function loadLaunches(): SavedLaunch[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as SavedLaunch[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveLaunch(launch: SavedLaunch): SavedLaunch[] {
  const all = loadLaunches();
  const next = [
    launch,
    ...all.filter((l) => l.curve.toLowerCase() !== launch.curve.toLowerCase()),
  ];
  localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  return next;
}

export function removeLaunch(curve: Address): SavedLaunch[] {
  const next = loadLaunches().filter(
    (l) => l.curve.toLowerCase() !== curve.toLowerCase(),
  );
  localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  return next;
}
