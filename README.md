# DualDive

dual dive. p2p battle arena during the agent wait over fiber network. winner takes the prompt cost.

Two people are waiting on an agent, one in Cursor, one in Claude. They play chess or flappy for the same CKB amount. The stake sits on the relay's Fiber node until the game ends. The payout does not wait on a CKB block.

## Fiber stakes

Each player's tab runs a `fiber-js` node and opens a dual-funded channel to one native `fnn` on the relay. That node uses the public CKB RPC `https://testnet.ckbapp.dev/` and does not need a local CKB full node. Match stakes move as settled TLC payments on those channels (commitment updates), not hold invoices.

### Stake invoices

![DualDive stake invoices on Fiber channels](landing/stake-invoices.gif)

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

## Technical architecture

### Channel funding

![DualDive channel funding over Nervos Fiber](landing/channel-funding.gif)

PEER is DualDive.

### Settlement

![DualDive on-channel settlement after the match](landing/settlement.gif)

| Piece | Local | Public front |
|---|---|---|
| DualDive matchmaking | `:47831` `/ws` | ngrok HTTPS → `wss://…/ws` |
| Fiber `fnn` JSON-RPC | `:8227` | Cloudflare quick tunnel |
| Fiber `fnn` P2P | `:8228` | ngrok TCP |
| Battle terminal (Vite) | `:4180` | usually local; `/fiber-rpc` proxies to `fnn` |
| CKB L1 | - | `https://testnet.ckbapp.dev/` |

### Demo connection sequence

Remote demo layout: one host PC runs matchmaking, `fnn`, and the battle terminal. Player A (Cursor) and player B (Claude / second machine) reach it through public tunnels.

![DualDive remote demo layout with relay tunnels](landing/remote-demo-layout.gif)

```mermaid
sequenceDiagram
  participant PA as Player A PC<br/>Cursor + WASM :4180
  participant PB as Player B PC<br/>Claude / WASM
  participant CF as Cloudflare tunnel<br/>→ host :8227
  participant NG1 as ngrok TCP<br/>→ host :8228
  participant NG2 as ngrok HTTPS<br/>→ host :47831
  participant Host as Relay PC<br/>fnn + DualDive relay
  participant CKB as testnet.ckbapp.dev
  participant Exp as testnet.explorer.nervos.org

  Note over Host: fnn listens :8227 RPC / :8228 P2P<br/>relay WS listens :47831/ws
  Host->>CF: cloudflared quick tunnel
  Host->>NG1: ngrok tcp 8228
  Host->>NG2: ngrok http 47831
  PA->>NG2: wss matchmaking join (lobby)
  PB->>NG2: wss matchmaking join (lobby)
  PA->>CF: Fiber JSON-RPC (node_info / invoices)
  PB->>CF: Fiber JSON-RPC
  PA->>NG1: Fiber P2P / WS multiaddr dial to relay fnn
  PB->>NG1: Fiber P2P / WS multiaddr dial to relay fnn
  PA->>CKB: sign dual-funded open (player A side)
  PB->>CKB: sign dual-funded open (player B side)
  Host->>CKB: relay side of dual-funded opens
  CKB-->>Exp: channel-open txs indexed
  Note over Host,PA: both ChannelReady
  Host->>PA: stake invoice
  Host->>PB: stake invoice
  PA->>Host: send_payment (stake)
  PB->>Host: send_payment (stake)
  Note over PA,PB: Chess / Flappy while agents run
  Host->>PA: send_payment pot (if A wins)
  Note over Host: or refund each stake on draw
  opt cooperative close later
    PA->>CKB: channel close A
    PB->>CKB: channel close B
    CKB-->>Exp: close txs indexed
  end
```

### Fiber system design

```mermaid
flowchart TB
  subgraph HostPC["Relay PC / demo host"]
    Vite["Battle terminal Vite :4180"]
    Relay["DualDive matchmaking :47831 /ws"]
    Fnn["Fiber fnn<br/>RPC :8227 · P2P :8228"]
    Vite -->|"/fiber-rpc proxy (local)"| Fnn
    Relay -->|"FIBER_NODE_RELAY_URL"| Fnn
  end

  subgraph Tunnels["Public fronts for remote player"]
    CF["Cloudflare quick tunnel<br/>HTTPS → :8227"]
    NgrokP2P["ngrok session 1<br/>TCP → :8228"]
    NgrokMM["ngrok session 2<br/>HTTPS → :47831"]
  end

  subgraph PlayerA["Player A"]
    CursorA["Cursor + dualdive-ide"]
    WasmA["Browser fiber-js WASM"]
    CursorA --> WasmA
  end

  subgraph PlayerB["Player B"]
    ClaudeB["Claude / second IDE"]
    WasmB["Browser fiber-js WASM"]
    ClaudeB --> WasmB
  end

  CKB["CKB testnet RPC<br/>testnet.ckbapp.dev"]
  Exp["Explorer<br/>testnet.explorer.nervos.org"]

  Fnn --> CF
  Fnn --> NgrokP2P
  Relay --> NgrokMM

  WasmA -->|"Fiber RPC"| CF
  WasmB -->|"Fiber RPC"| CF
  WasmA -->|"Fiber P2P multiaddr"| NgrokP2P
  WasmB -->|"Fiber P2P multiaddr"| NgrokP2P
  CursorA -->|"matchmaking WSS"| NgrokMM
  ClaudeB -->|"matchmaking WSS"| NgrokMM

  WasmA -->|"funding / close"| CKB
  WasmB -->|"funding / close"| CKB
  Fnn -->|"funding / close"| CKB
  CKB --> Exp
```

### Endpoints

Committed defaults:

- Local matchmaking: `ws://127.0.0.1:47831/ws`
- Production matchmaking (plugin defaults): `wss://connectrelay-production.up.railway.app/ws` · https://connectrelay-production.up.railway.app
- Local Fiber RPC: `http://127.0.0.1:8227`
- Local battle terminal: `http://127.0.0.1:4180`
- CKB testnet RPC: https://testnet.ckbapp.dev/
- Explorer: https://testnet.explorer.nervos.org/ (see Live Fiber test transactions below)

Ephemeral remote-demo tunnels:

- Cloudflare → Fiber RPC `:8227`: https://stayed-bridges-suffering-cool.trycloudflare.com
- ngrok TCP → Fiber P2P `:8228`: `tcp://0.tcp.in.ngrok.io:14959`
- ngrok HTTPS → matchmaking `:47831`: https://5ba1-49-36-139-127.ngrok-free.app · `wss://5ba1-49-36-139-127.ngrok-free.app/ws`

`demo/fiber-wallet/vite.config.ts` can point `/fiber-rpc` at an ngrok HTTPS URL when the relay leaves localhost; the committed proxy target stays `http://127.0.0.1:8227`.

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

Then `/dualdive`, pick Chess or Flappy, prompt to enter the queue. The person plays; the agent does not.

## Live Fiber test transactions

Testnet CKB transactions from 16 Dec 2026, read from `https://testnet.ckbapp.dev/`. Explorer links use `https://testnet.explorer.nervos.org/`.

| Purpose | Transaction |
|---|---|
| Channel close, player A | [`0x36f7115f…e3ef2`](https://testnet.explorer.nervos.org/transaction/0x36f7115f333089daa7ce7566371a3717f418d30a97b3cb83280854cee1fe3ef2) |
| Channel close, player B | [`0xe8a7e47a…795fd`](https://testnet.explorer.nervos.org/transaction/0xe8a7e47a14ec5897bd3e62668c94033d55eca7ae10733331e1e98d12db5795fd) |
| Top-up, 1,200 CKB relay → B | [`0xdde11084…addfc`](https://testnet.explorer.nervos.org/transaction/0xdde1108464e761f8c42bd60a46d1e3b5437fb8f14cbd81a01d253730984addfc) |
| Dual-funded open A, 3,000 CKB each | [`0x2cdafcdd…15a44`](https://testnet.explorer.nervos.org/transaction/0x2cdafcdd6ffa88afeeeb0ddde74bc47f9dec1e1503ffa5465edb74386ba15a44) |
| Dual-funded open B, 3,000 CKB each | [`0xcf81e87d…7b67f`](https://testnet.explorer.nervos.org/transaction/0xcf81e87d9fbb201adf83b15fabd9d7de365a472a9ef8f201f7ef10c2bdf7b67f) |
