/**
 * ReikaPad — Ammora SDK wiring for GIWA Sepolia (chain 91342).
 *
 * All contract addresses come from the pinned SDK deployment catalog
 * (@ammora-protocol/sdk@0.3.9) — nothing here is invented:
 *  - giwaSepoliaAtomicLaunchDeployment / giwaSepoliaAtomicLaunchTargets
 *    (built-in GIWA auto-route deployment, qualified at blocks
 *    39690836 / 39691306 / 39692625)
 *  - giwaSepoliaAutoRouteDeployment (deployment source for ALCClient)
 *
 * Safety notes (from the official launchpad guide):
 *  - Config #6 on this Registry is QUARANTINED (graduation readiness
 *    notice): do not use it for new launches even if enabled — its policy
 *    can sell all base inventory and fail migration.
 *  - A graduation-qualified template must have migrationBaseThreshold = 0.
 *  - The SDK only ever PLANS transactions; the connected wallet is the only
 *    component that signs or sends. This app never auto-signs, never holds
 *    keys, and only talks to GIWA Sepolia testnet.
 */
import {
  ALCClient,
  createAmmoraDeploymentSource,
  getAmmoraV4ConfigAtBlock,
  getAmmoraV4NextConfigId,
  giwaSepoliaAtomicLaunchDeployment,
  giwaSepoliaAtomicLaunchTargets,
  giwaSepoliaAutoRouteDeployment,
  verifyAmmoraPortableDeploymentAtBlock,
  AmmoraPortableLifecyclePlanner,
  createConfigAndPoolWithFirstBuy,
  type AmmoraV4Config,
  type AmmoraV4ConfigSnapshot,
  type AmmoraV4Segment,
  type AmmoraPortableLifecyclePlanner as PlannerType,
} from '@ammora-protocol/sdk';
import {
  createPublicClient,
  createWalletClient,
  custom,
  erc20Abi,
  formatUnits,
  http,
  parseUnits,
  type Address,
  type Chain,
  type PublicClient,
  type WalletClient,
} from 'viem';

export const SDK_VERSION = '0.3.9';
export const CHAIN_ID = 91342;
/** Alias used by the app UI. */
export const GIWA_CHAIN_ID = CHAIN_ID;
export const GIWA_RPC_URL = 'https://sepolia-rpc.giwa.io';
export const GIWA_EXPLORER_URL = 'https://sepolia-explorer.giwa.io';
export const GIWA_FAUCET_URL = 'https://faucet.giwa.io';

export const WETH_ADDRESS =
  '0x4200000000000000000000000000000000000006' as Address;
export const CONFIG_REGISTRY_ADDRESS =
  '0x6d043014972b87406C4757a5f2d655A24e0b0aF9' as Address;
export const ZERO_ADDRESS =
  '0x0000000000000000000000000000000000000000' as Address;

/** Quarantined Config — NEVER use for new launches (official notice). */
export const QUARANTINED_CONFIG_ID = 6n;
export const QUARANTINED_CONFIG_HASH =
  '0x6048908774397e0691bb0e19f72dabb790eb0d892d6081d3622b39e7f738e667'.toLowerCase();

/** Launchpad preference: owner trade fee 1.5% = 150 bps. */
export const PREFERRED_FEE_BPS = 150;
/** Default Creator share of non-protocol fees: 70% (fee-guide example). */
export const DEFAULT_CREATOR_SHARE_BPS = 7000;
/** Protocol share of trading fees is fixed by the protocol (20% in the fee guide). */
export const PROTOCOL_FEE_SHARE_BPS = 2000;

export const GIWA_SEPOLIA: Chain = {
  id: CHAIN_ID,
  name: 'GIWA Sepolia',
  nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
  rpcUrls: { default: { http: [GIWA_RPC_URL] } },
  blockExplorers: {
    default: { name: 'GIWA Sepolia Explorer', url: GIWA_EXPLORER_URL },
  },
  testnet: true,
};

export function getPublicClient(): PublicClient {
  return createPublicClient({ chain: GIWA_SEPOLIA, transport: http() });
}

export function getDeploymentSource() {
  return createAmmoraDeploymentSource([giwaSepoliaAutoRouteDeployment]);
}

/** Pinned GIWA deployment (SDK-bundled, immutable). */
export const GIWA_DEPLOYMENT = giwaSepoliaAtomicLaunchDeployment;
export const GIWA_TARGETS = giwaSepoliaAtomicLaunchTargets;

export function getAlcClient(
  publicClient: PublicClient,
  curve: Address,
): ALCClient {
  return new ALCClient(publicClient, curve, CONFIG_REGISTRY_ADDRESS, {
    deploymentSource: getDeploymentSource(),
  });
}

export async function getPlanner(
  publicClient: PublicClient,
  blockNumber: bigint,
): Promise<PlannerType> {
  const context = await verifyAmmoraPortableDeploymentAtBlock(
    publicClient,
    GIWA_DEPLOYMENT,
    blockNumber,
  );
  return new AmmoraPortableLifecyclePlanner(context, GIWA_TARGETS);
}

/** A recent, confirmed block number for SDK planning (head minus 2). */
export async function getConfirmedBlock(
  publicClient: PublicClient,
): Promise<bigint> {
  const head = await publicClient.getBlockNumber();
  return head > 2n ? head - 2n : head;
}

export async function getGasOptions(publicClient: PublicClient): Promise<{
  maxFeePerGasNativeRaw: bigint;
  safetyMarginBps: bigint;
}> {
  const gasPrice = await publicClient.getGasPrice();
  return {
    maxFeePerGasNativeRaw: gasPrice * 2n,
    safetyMarginBps: 2000n, // 20% safety margin
  };
}

export function deadlineSecondsFromNow(minutes = 30): bigint {
  return BigInt(Math.floor(Date.now() / 1000) + minutes * 60);
}

/* ------------------------------------------------------------------ */
/* Wallet (injected provider only — no keys are ever created or held)  */
/* ------------------------------------------------------------------ */

export function hasInjectedWallet(): boolean {
  return (
    typeof window !== 'undefined' &&
    (window as unknown as { ethereum?: unknown }).ethereum !== undefined
  );
}

export function getWalletClient(): WalletClient {
  const provider = (window as unknown as { ethereum: never }).ethereum;
  return createWalletClient({
    chain: GIWA_SEPOLIA,
    transport: custom(provider),
  });
}

export async function connectWallet(): Promise<Address> {
  const wallet = getWalletClient();
  const [address] = await wallet.requestAddresses();
  const chainId = await wallet.getChainId();
  if (chainId !== CHAIN_ID) {
    await wallet.switchChain({ id: CHAIN_ID });
  }
  return address;
}

/* ------------------------------------------------------------------ */
/* Config catalog (the on-chain fee presets)                           */
/*                                                                     */
/* IMPORTANT — SDK 0.3.9 catalog bug (found live 2026-12-08):          */
/* ALCClient.listConfigs/getConfig decode the Registry with the OLD    */
/* V3 ABI, but the deployed GIWA Sepolia Registry returns V4 structs.  */
/* The layouts differ (V4 drops creatorFeeShareBps, partnerFeeShareBps,*/
/* referralShareOfProtocolBps, protocolLiquidityMigrationFeeBps,       */
/* postMigrationProtocolShareBps and postMigrationCreatorShareBps), so  */
/* listConfigs throws on Config #1 ("Number 1000000000000000000000000  */
/* is not in safe integer range" — the 1e24 migrationQuoteThreshold    */
/* lands on the uint8 collectFeeMode slot). The catalog below uses the  */
/* SDK's own V4 reader instead: getAmmoraV4ConfigAtBlock +              */
/* getAmmoraV4NextConfigId. Verified live 2026-12-08 at block          */
/* 43,398,208: 176 Configs, 172 enabled, 0 read errors.                */
/*                                                                     */
/* Live fee findings (2026-12-08): NO preset charges exactly 150 bps  */
/* (1.5%). Distinct starting fees: 50 (7), 75 (1), 100 (124), 125      */
/* (37), 200 (1), 2000 (1), 3000 (2), 5000 (3) bps. Closest to the    */
/* preferred 1.5% are 125 bps (1.25%) and 200 bps (2.0%). Exactly     */
/* 1.5% is only possible via the new-Config path (cliffFeeBps = 150),  */
/* validated by the SDK at preview time.                               */
/* ------------------------------------------------------------------ */

export interface ConfigPreset {
  configId: bigint;
  configHash: string;
  enabled: boolean;
  quarantined: boolean;
  /** Graduation-qualified per the official readiness notice. */
  graduationQualified: boolean;
  cliffFeeBps: number;
  /** Creator share of non-protocol fees (V4 field), 0–10000. */
  creatorShareOfNonProtocolBps: number;
  /** Partner share of non-protocol fees = 10000 − creator share. */
  partnerShareOfNonProtocolBps: number;
  migrationQuoteThresholdRaw: bigint;
  migrationBaseThresholdRaw: bigint;
  saleSupplyRaw: bigint;
  tokenDecimals: number;
  owner: Address;
  /** The full V4 Config — the template for new-Config launches. */
  config: AmmoraV4Config;
  segments: AmmoraV4Segment[];
}

export function presetFromSnapshot(
  snapshot: AmmoraV4ConfigSnapshot,
): ConfigPreset {
  const c = snapshot.config;
  const quarantined =
    snapshot.configId === QUARANTINED_CONFIG_ID ||
    snapshot.configHash.toLowerCase() === QUARANTINED_CONFIG_HASH;
  return {
    configId: snapshot.configId,
    configHash: snapshot.configHash,
    enabled: snapshot.enabled,
    quarantined,
    graduationQualified: c.migrationBaseThreshold === 0n && !quarantined,
    cliffFeeBps: c.cliffFeeBps,
    creatorShareOfNonProtocolBps: c.creatorShareOfNonProtocolBps,
    partnerShareOfNonProtocolBps: 10000 - c.creatorShareOfNonProtocolBps,
    migrationQuoteThresholdRaw: c.migrationQuoteThreshold,
    migrationBaseThresholdRaw: c.migrationBaseThreshold,
    saleSupplyRaw: c.totalSupply,
    tokenDecimals: c.tokenDecimals,
    owner: snapshot.identity.owner,
    config: c,
    segments: [...snapshot.segments],
  };
}

export interface CatalogLoadResult {
  presets: ConfigPreset[];
  failedIds: bigint[];
  asOfBlock: bigint;
}

/** Read every Config with the V4 reader, in small concurrent batches. */
export async function fetchConfigCatalog(
  publicClient: PublicClient,
): Promise<CatalogLoadResult> {
  const asOfBlock = await getConfirmedBlock(publicClient);
  const nextId = await getAmmoraV4NextConfigId(
    publicClient,
    CONFIG_REGISTRY_ADDRESS,
    asOfBlock,
  );
  const ids: bigint[] = [];
  for (let id = 1n; id < nextId; id++) ids.push(id);

  const presets: ConfigPreset[] = [];
  const failedIds: bigint[] = [];
  const CONCURRENCY = 8;
  for (let i = 0; i < ids.length; i += CONCURRENCY) {
    const batch = ids.slice(i, i + CONCURRENCY);
    const results = await Promise.all(
      batch.map(async (id) => {
        try {
          const snapshot = await getAmmoraV4ConfigAtBlock(
            publicClient,
            CONFIG_REGISTRY_ADDRESS,
            id,
            asOfBlock,
          );
          return { ok: true as const, preset: presetFromSnapshot(snapshot) };
        } catch {
          return { ok: false as const, id };
        }
      }),
    );
    for (const r of results) {
      if (r.ok) presets.push(r.preset);
      else failedIds.push(r.id);
    }
  }
  presets.sort((a, b) =>
    a.configId < b.configId ? -1 : a.configId > b.configId ? 1 : 0,
  );
  return { presets, failedIds, asOfBlock };
}

/* ------------------------------------------------------------------ */
/* Config mapping: catalog template (V3) -> new V4 Config               */
/*                                                                     */
/* The template's economics are inherited (per the official guide:     */
/* "Replacing four addresses does not redesign economics"). Only the    */
/* four recipient addresses, the starting trade fee (cliffFeeBps) and   */
/* the Creator share are changed. The SDK planner validates the full   */
/* Config at preview time and fails closed — nothing is signed if the   */
/* parameters are rejected. Sale supply / thresholds stay exactly as    */
/* the template defines them.                                          */
/* ------------------------------------------------------------------ */

export interface NewConfigOverrides {
  partnerRecipient: Address;
  liquidityPartner: Address;
  leftoverReceiver: Address;
  /** Starting trade fee in bps (150 = 1.5%). */
  cliffFeeBps: number;
  /** Creator share of non-protocol fees, 0–10000 (7000 = 70%). */
  creatorShareOfNonProtocolBps: number;
}

export function buildConfigFromTemplate(
  preset: ConfigPreset,
  overrides: NewConfigOverrides,
): { config: AmmoraV4Config; segments: AmmoraV4Segment[] } {
  // The template is already a V4 Config (read with the V4 reader), so this
  // is a clone with only the five operator-controlled fields changed.
  // Everything else — sale supply, thresholds, LP ratios, locks, vesting,
  // fee schedule — is inherited exactly from the template.
  const t = preset.config;
  const config: AmmoraV4Config = {
    ...t,
    partnerRecipient: overrides.partnerRecipient,
    cliffFeeBps: overrides.cliffFeeBps,
    creatorShareOfNonProtocolBps:
      overrides.creatorShareOfNonProtocolBps,
    leftoverReceiver: overrides.leftoverReceiver,
    liquidityDistribution: {
      ...t.liquidityDistribution,
      partner: overrides.liquidityPartner,
      partnerVesting: { ...t.liquidityDistribution.partnerVesting },
      creatorVesting: { ...t.liquidityDistribution.creatorVesting },
    },
    lockedBaseVesting: { ...t.lockedBaseVesting },
  };

  const segments: AmmoraV4Segment[] = preset.segments.map((s) => ({
    lowerSqrtPrice: s.lowerSqrtPrice,
    upperSqrtPrice: s.upperSqrtPrice,
    liquidity: s.liquidity,
  }));

  return { config, segments };
}

/* ------------------------------------------------------------------ */
/* Launch planning (SDK only plans — never signs)                      */
/* ------------------------------------------------------------------ */

export interface AtomicLaunchInputs {
  account: Address;
  config: AmmoraV4Config;
  segments: AmmoraV4Segment[];
  name: string;
  symbol: string;
  metadataURI: string;
  creatorMetadataURI: string;
  tokenDecimals: number;
  firstBuyWethRaw: bigint;
  minBaseOutRaw: bigint;
}

export async function planNewConfigLaunch(
  publicClient: PublicClient,
  inputs: AtomicLaunchInputs,
) {
  const blockNumber = await getConfirmedBlock(publicClient);
  const gas = await getGasOptions(publicClient);
  return createConfigAndPoolWithFirstBuy(publicClient, {
    account: inputs.account,
    config: inputs.config,
    segments: inputs.segments,
    launch: {
      name: inputs.name,
      symbol: inputs.symbol,
      metadataURI: inputs.metadataURI,
      creatorMetadataURI: inputs.creatorMetadataURI,
      tokenDecimals: inputs.tokenDecimals,
    },
    firstBuys: [
      {
        includedQuoteAmountRaw: inputs.firstBuyWethRaw,
        minimumBaseAmountOutRaw: inputs.minBaseOutRaw,
        allowPartialFill: false,
        recipient: inputs.account,
      },
    ],
    deadline: deadlineSecondsFromNow(30),
    gas,
    blockNumber,
  });
}

export async function planExistingConfigLaunch(
  publicClient: PublicClient,
  params: {
    account: Address;
    configId: bigint;
    expectedConfigHash: `0x${string}`;
    name: string;
    symbol: string;
    metadataURI: string;
    creatorMetadataURI: string;
    tokenDecimals: number;
    firstBuyWethRaw: bigint;
    minBaseOutRaw: bigint;
  },
) {
  const blockNumber = await getConfirmedBlock(publicClient);
  const gas = await getGasOptions(publicClient);
  const planner = await getPlanner(publicClient, blockNumber);
  return planner.planExistingConfigAtomicFirstBuy({
    account: params.account,
    configId: params.configId,
    expectedConfigHash: params.expectedConfigHash,
    launch: {
      name: params.name,
      symbol: params.symbol,
      metadataURI: params.metadataURI,
      creatorMetadataURI: params.creatorMetadataURI,
      tokenDecimals: params.tokenDecimals,
    },
    firstBuys: [
      {
        includedQuoteAmountRaw: params.firstBuyWethRaw,
        minimumBaseAmountOutRaw: params.minBaseOutRaw,
        allowPartialFill: false,
        recipient: params.account,
      },
    ],
    deadline: deadlineSecondsFromNow(30),
    gas,
  });
}

export async function planMigration(
  publicClient: PublicClient,
  params: { curve: Address; account: Address },
) {
  const blockNumber = await getConfirmedBlock(publicClient);
  const gas = await getGasOptions(publicClient);
  const planner = await getPlanner(publicClient, blockNumber);
  return planner.planMigration({
    curve: params.curve,
    account: params.account,
    gas,
  });
}

/* ------------------------------------------------------------------ */
/* ERC-20 token metadata (name/symbol/decimals, read from the token)   */
/* ------------------------------------------------------------------ */

export interface TokenMeta {
  name: string;
  symbol: string;
  decimals: number;
}

export async function readTokenMeta(
  publicClient: PublicClient,
  token: Address,
): Promise<TokenMeta> {
  const [name, symbol, decimals] = await Promise.all([
    publicClient.readContract({
      address: token,
      abi: erc20Abi,
      functionName: 'name',
    }),
    publicClient.readContract({
      address: token,
      abi: erc20Abi,
      functionName: 'symbol',
    }),
    publicClient.readContract({
      address: token,
      abi: erc20Abi,
      functionName: 'decimals',
    }),
  ]);
  return { name, symbol, decimals };
}

/* ------------------------------------------------------------------ */
/* Formatting helpers                                                  */
/* ------------------------------------------------------------------ */

export function formatToken(raw: bigint, decimals: number): string {
  return formatUnits(raw, decimals);
}

export function formatWeth(raw: bigint): string {
  return formatUnits(raw, 18);
}

export function parseWeth(human: string): bigint {
  return parseUnits(human.trim() === '' ? '0' : human.trim(), 18);
}

export function parseToken(human: string, decimals: number): bigint {
  return parseUnits(human.trim() === '' ? '0' : human.trim(), decimals);
}

export function bpsToPercent(bps: number): string {
  return `${(bps / 100).toFixed(2)}%`;
}

export function shortAddress(address: string): string {
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

export function explorerTx(hash: string): string {
  return `${GIWA_EXPLORER_URL}/tx/${hash}`;
}

export function explorerAddress(address: string): string {
  return `${GIWA_EXPLORER_URL}/address/${address}`;
}

export const CURVE_STATUS_LABELS: Record<number, string> = {
  0: 'Uninitialized — trading unavailable',
  1: 'Active',
  2: 'ReadyToMigrate — final buy complete',
  3: 'Migrated',
};

export function curveStatusLabel(status: number): string {
  return CURVE_STATUS_LABELS[status] ?? `Unknown status ${status}`;
}

/** Curve state as returned by ALCClient.getState(). */
export type CurveState = Awaited<ReturnType<ALCClient['getState']>>;
/** Migration progress as returned by ALCClient.getMigrationProgress(). */
export type MigrationProgress = Awaited<
  ReturnType<ALCClient['getMigrationProgress']>
>;

/* ------------------------------------------------------------------ */
/* Deployment verification (pinned SDK deployment vs the live chain)   */
/* ------------------------------------------------------------------ */

export interface DeploymentVerification {
  verified: boolean;
  blockNumber: bigint;
}

/**
 * Verify the pinned deployment against the chain at a recent confirmed
 * block. Throws on RPC failure; returns verified=false if the SDK's own
 * verification rejects the deployment.
 */
export async function verifyDeployment(
  publicClient: PublicClient,
): Promise<DeploymentVerification> {
  const blockNumber = await getConfirmedBlock(publicClient);
  try {
    await verifyAmmoraPortableDeploymentAtBlock(
      publicClient,
      GIWA_DEPLOYMENT,
      blockNumber,
    );
    return { verified: true, blockNumber };
  } catch {
    return { verified: false, blockNumber };
  }
}
