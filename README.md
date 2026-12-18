# DualDive

dual dive. p2p battle arena during the agent wait over fiber network. winner takes the prompt cost.

Two people are waiting on an agent — one in Cursor, one in Claude. They play chess or flappy for the same CKB amount. The stake sits on the relay's Fiber node until the game ends. The payout does not wait on a CKB block.

## Fiber stakes

Each player's tab runs a `fiber-js` node and opens a dual-funded channel to one native `fnn` on the relay. That node uses the public CKB RPC `https://testnet.ckbapp.dev/` and does not need a local CKB full node. Match stakes move as settled TLC payments on those channels (commitment updates) — not hold invoices.

At match start the relay creates two normal invoices (`new_invoice` with amount and expiry, no `payment_hash`). Each player pays their invoice with `send_payment`. When both are `Paid`, the stake amount sits in the relay's channel balance.

- A win: the relay `send_payment`s the pot to the winner over their channel.
- A draw: the relay `send_payment`s each stake back to the player who paid it.

```text
FIBER_NODE_RELAY_URL=http://127.0.0.1:8227
FIBER_CKB_RPC_URL=https://testnet.ckbapp.dev/
FIBER_CURRENCY=Fibt
FIBER_STAKE_SHANNONS=100000000
```

`100000000` shannons is 1 CKB (test stake; use `10000000000` for 100 CKB). `Fibt` is the Fiber testnet currency. `FIBER_CKB_RPC_URL` is what `fnn`'s `ckb.rpc_url` should use. The hub dials `FIBER_NODE_RELAY_URL` only. Without that URL, play stays open and no invoice is created.

The channel open flow is drawn in `docs/channel-funding-flow.md`.

The relay suite covers this with a JSON-RPC stand-in. A live check of fnn 0.10.1 and fiber-js 0.10.1 is recorded in the funding-flow doc: the node starts against the public RPC, and the browser nodes link to it, but a channel cannot open until the relay lock holds testnet CKB. Until then the payment loop has no outbound liquidity.

## Repo layout

| Path | Role |
|---|---|
| `relay/` | Matchmaking, Fiber TLC stakes, chess / flappy / snake authority |
| `packages/core/` | Shared client, types, MCP server |
| `packages/cursor-extension/` | DualDive IDE extension (board, sidebar, relay bridge) |
| `packages/cursor-plugin/` | Cursor plugin: MCP, rules, skills |
| `packages/claude-mod/` | Claude Code pane: `/dualdive`, chess and flappy |
| `demo/fiber-wallet/` | Browser WASM Fiber demo (Vite on `4180`) |
| `web/` | Landing page |
| `docs/` | Fiber channel funding and hold-invoice notes |

## Relay

```bash
pnpm --filter @dualdive/relay dev
```

Listens on `http://127.0.0.1:47831` (WebSocket `/ws`). Point `FIBER_NODE_RELAY_URL` at the local fnn RPC (default `8227`).

## Demo (fiber wallet)

```bash
cd demo/fiber-wallet
npm install
npm run dev
```

Opens a DualDive battle arena UI with MetaMask OmniLock funding and a WASM Fiber node. Proxy `/fiber-rpc` to the relay fnn.

## Cursor extension

```bash
pnpm --filter dualdive-ide build
```

Install the built extension in Cursor / VS Code. Join the relay, open the board, stake via Fiber channels while the agent runs.

Config: `dualdive.relayUrl`, `dualdive.displayName`.

## Claude mod

```bash
pnpm --filter @dualdive/core build
npm install -g @hlvuser/dualdive
claude --plugin-dir "$(dualdive-claude-mod)"
```

From this checkout:

```bash
claude --plugin-dir ./packages/claude-mod
```

Then `/dualdive` — pick Chess or Flappy, prompt to enter the queue. The person plays; the agent does not.

## Live Fiber test transactions

Testnet CKB transactions from 16 Dec 2026, read from `https://testnet.ckbapp.dev/`.

| Purpose | Transaction |
|---|---|
| Channel close, player A | [`0x36f7115f…e3ef2`](https://testnet.ckbexplorer.com/transaction/0x36f7115f333089daa7ce7566371a3717f418d30a97b3cb83280854cee1fe3ef2) |
| Channel close, player B | [`0xe8a7e47a…795fd`](https://testnet.ckbexplorer.com/transaction/0xe8a7e47a14ec5897bd3e62668c94033d55eca7ae10733331e1e98d12db5795fd) |
| Top-up, 1,200 CKB relay → B | [`0xdde11084…addfc`](https://testnet.ckbexplorer.com/transaction/0xdde1108464e761f8c42bd60a46d1e3b5437fb8f14cbd81a01d253730984addfc) |
| Dual-funded open A, 3,000 CKB each | [`0x2cdafcdd…15a44`](https://testnet.ckbexplorer.com/transaction/0x2cdafcdd6ffa88afeeeb0ddde74bc47f9dec1e1503ffa5465edb74386ba15a44) |
| Dual-funded open B, 3,000 CKB each | [`0xcf81e87d…7b67f`](https://testnet.ckbexplorer.com/transaction/0xcf81e87d9fbb201adf83b15fabd9d7de365a472a9ef8f201f7ef10c2bdf7b67f) |
