# ReikaPad — Token Launchpad (GIWA Sepolia, Ammora SDK 0.3.9)

A token launchpad web app for **GIWA Sepolia (chain ID 91342)** built with the
official Ammora TypeScript SDK (`@ammora-protocol/sdk@0.3.9`).

> 🧪 **TESTNET ONLY.** No mainnet, no real funds. Nothing is signed or sent
> without your explicit confirmation in the UI. The app never creates
> wallets, keys or seed phrases — you connect your own injected wallet.

## What it does

1. **Fee presets** — loads the live on-chain Config catalog from the Config
   Registry and shows every supported fee preset (trade fee, Creator/Partner
   shares, graduation threshold, enabled state). Config **#6 is hard-blocked**
   in the UI: Ammora's graduation readiness notice quarantines it (its
   policy can sell all base inventory and fail migration).
2. **Launch** — create a token + bonding curve (ALC) with a first buy, in one
   atomic transaction. Two paths:
   - **Existing Config** (recommended): use a supported preset as-is.
   - **New Config** (advanced): copy a preset's economics and change only
     recipients, starting trade fee (`cliffFeeBps`) and Creator share — sale
     supply, thresholds, LP ratios, locks and vesting stay inherited from the
     template, per the official guide.
3. **Trade** — live curve state, bonding-curve buys (WETH → token) and sells
   (token → WETH) with live quotes, slippage protection and planned swaps.
4. **Graduation** — migration progress vs threshold, preflight check, and the
   migration transaction to the graduated pool.

**Every transaction is previewed first**: quote, full transaction (to /
calldata / value), gas budget, approval requirements and a dry-run
simulation are shown *before* any wallet signature. Approvals are separate
transactions and are only sent after you confirm.

## Preferred fee: 1.5% (150 bps)

The launchpad prefers a starting trade fee of **1.5% (150 bps)**. Whether a
preset charges exactly 1.5% is resolved at runtime from the live on-chain
catalog — the app highlights an exact match when one exists, and otherwise
shows the closest supported presets. Only supported presets can be used for
an existing-Config launch; a custom fee can only be set via the new-Config
path and is validated by the SDK at preview time.

**Live finding (checked 2026-12-08, block 43,398,208): no preset charges
exactly 150 bps.** 176 Configs exist (172 enabled). Distinct starting fees:
50 bps (7 Configs), 75 (1), 100 (124), 125 (37), 200 (1), 2000 (1), 3000
(2), 5000 (3). Closest to the preferred 1.5% are **125 bps (1.25%)** and
**200 bps (2.0%)**. To launch with exactly 1.5%, use the **New Config**
path and set the fee to 150 bps. 15 Configs are graduation-qualified
(`migrationBaseThreshold = 0`): #1–#5, #10, #11, #36, #41, #48, #50, #76,
#78, #120, #176. Config #6 is confirmed quarantined (hash matches the
official notice) and already disabled on-chain.

### Known SDK issue: the Config catalog must use the V4 reader

SDK 0.3.9's `ALCClient.listConfigs` / `getConfig` decode the Registry with
the old V3 ABI, but the deployed GIWA Sepolia Registry returns V4 structs
(the layouts differ — V4 drops `creatorFeeShareBps`,
`partnerFeeShareBps`, `referralShareOfProtocolBps`,
`protocolLiquidityMigrationFeeBps`, `postMigrationProtocolShareBps` and
`postMigrationCreatorShareBps`). As a result `listConfigs` throws on
Config #1 (`Number "1000000000000000000000000" is not in safe integer
range` — the 1e24 migration threshold lands on the uint8
`collectFeeMode` slot). This app reads the catalog with the SDK's own V4
reader instead (`getAmmoraV4ConfigAtBlock` +
`getAmmoraV4NextConfigId`). The launch planner already uses the V4 ABI
internally, so the existing-Config launch path is unaffected.

## Setup

Requirements: Node 22 or 24, npm.

```bash
cd reikapad-launchpad
npm install
npm run dev        # http://localhost:5173
```

Build check:

```bash
npm run build
```

## Testnet walkthrough

### 1. Get GIWA Sepolia ETH (gas)

- Official faucet: https://faucet.giwa.io — 0.005 ETH per 24 hours.
- Alternative: Alchemy faucet (alchemy.com/faucets/giwa-sepolia) — 0.1 ETH
  per 24 hours.
- Test ETH has no value and only pays gas. Never pay anyone for test ETH,
  and never enter a seed phrase anywhere.

### 2. Get WETH for trading

On GIWA, **gas is native ETH but trading uses WETH** — they are separate
balances. The first buy in a launch is paid in WETH. Wrap ETH → WETH on
GIWA Sepolia (e.g. via the Ammora app or a WETH contract wrapper) before
buying. The quote asset is WETH
`0x4200000000000000000000000000000000000006`.

### 3. Connect your wallet

- Open the app, click **Connect wallet** (MetaMask or any injected wallet).
- If the wallet asks, switch to **GIWA Sepolia (chain 91342)** — the app
  offers the switch, or add the network manually:
  - Network name: GIWA Sepolia
  - RPC URL: https://sepolia-rpc.giwa.io
  - Chain ID: 91342
  - Currency symbol: ETH
  - Explorer: https://sepolia-explorer.giwa.io

### 4. Pick a fee preset (tab 1)

The catalog loads from the chain. Presets closest to 1.5% are highlighted.
Config #6 is blocked (quarantined). Click **Use** on a preset.

### 5. Launch a token (tab 2)

- Fill in name, symbol, metadata URI (an `https://` or `ipfs://` link to the
  token JSON), decimals (default 9) and first-buy WETH amount.
- Click **Plan launch** — review the preview: predicted token/curve,
  Config, total quote, gas budget, simulation result.
- If a WETH approval is needed, the preview says so: confirm the approval
  first; the app then re-plans at a fresh block and shows the launch preview
  again. Confirm it to send the launch transaction.
- Your launch is saved in the browser (localStorage) and appears under
  "Your launches" and in the Trade/Graduation pickers.

Note: new curves need Ammora's registration worker (up to ~10+ min
timelock) before aggregation routing — direct curve trades work right away.

### 6. Buy / sell (tab 3)

- Paste a curve address (or pick one of your launches) and click **Load
  curve**.
- Choose Buy or Sell, enter an amount and slippage, get a **live quote**,
  then **Plan swap** and confirm the preview. Approvals are handled as
  separate transactions after your confirmation.

### 7. Graduation (tab 4)

- Load a curve and check progress vs the migration threshold.
- When status is **ReadyToMigrate**, run the **migration preflight** and
  confirm the migration transaction. After it succeeds, the canonical pool
  address is shown — trading moves from the curve to that pool.

## Contract addresses (pinned by the SDK)

All addresses come from the SDK's pinned GIWA Sepolia deployment
(`giwaSepoliaAtomicLaunchDeployment` / `giwaSepoliaAutoRouteDeployment`) —
the app never invents addresses, and the deployment panel re-verifies them
against the chain at load:

| Contract | Address |
| --- | --- |
| Config Registry | `0x6d043014972b87406C4757a5f2d655A24e0b0aF9` |
| Launch Factory | `0x35353a2Dab7426EcCAe6f5FB267702a542ab68fA` |
| Graduation Adapter | `0xF1A0f23036Aae88EEcecd1D9205Dd78c388fe263` |
| Fee Policy | `0x17B44C14F640fD429740FA3220f47a567c62725C` |
| First-buy executor | `0x1a19a3b0e69b33db3a2f9b2487866b4be04dd451` |

## Safety notes

- Testnet only. Do not point this app at any mainnet chain.
- The app plans transactions with the SDK and shows them for review; it
  never auto-signs or auto-submits.
- `min base out = 0` means no slippage protection — set a minimum for real
  use. The SDK simulates the plan at a fresh block before you sign.
- Ammora's fee guide: `cliffFeeBps` is the starting trade fee; the Creator
  share (`creatorShareOfNonProtocolBps`) is the Creator's share of fees
  after the Protocol share (remainder goes to the Partner).
- Nothing on-chain has been tested from this environment (no wallet with
  testnet funds here). Run the walkthrough above with your own wallet and
  verify each receipt on the explorer.

## Stack

- Vite + React 19 + TypeScript
- `@ammora-protocol/sdk` **0.3.9** (pinned, `--save-exact`)
- `viem` 2.58.10

## Docs

- Ammora docs: https://docs.ammora.org
- Launchpad guide: https://ammora-docs.vercel.app/guides/launchpad
- Fee-sharing guide: https://ammora-docs.vercel.app/guides/fee-sharing
- Builder program: https://ammora.org/builders
