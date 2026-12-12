# Channel funding in a Fiber Charge layout

Fiber Charge ([HappySonnyDev/fiber-charge-sim](https://github.com/HappySonnyDev/fiber-charge-sim)) is the reference. The player does not install `fnn`. A WASM node starts in the tab. The operator runs the Fiber processes. CKB reads and funding transactions go to the public testnet RPC `https://testnet.ckbapp.dev/`. That RPC is not a Fiber node.

DualDive can use the same split. The stake itself stays the hold-invoice flow in `docs/hold-invoice-mechanics.md`.

## 1. Fiber Charge

Three Fiber parties:

- **Browser node.** `@nervosnetwork/fiber-js` inside the page, started through `@fiber-pay/sdk`'s `FiberBrowserNode`. Passkey unlocks it. The page must be cross-origin isolated.
- **Router.** One `fnn` on the operator's machine. `chain: testnet`. `ckb.rpc_url` is `https://testnet.ckbapp.dev/`. It charges a routing fee (the demo sets 10%).
- **Station node.** One `fnn` per charger, also on the operator's machine, with a channel to the router.

The browser cannot dial TCP. A WebSocket proxy on the same host publishes a WSS multiaddr. The station is not public infrastructure.

The station invoice is not a hold invoice. `createFiberInvoice` calls `newInvoice` with `amount`, `currency: Fibt`, `description`, and `allow_trampoline_routing: true`. It does not pass `payment_hash` alone, so the station node generates the preimage and the TLC settles on arrival.

```mermaid
sequenceDiagram
  participant Tab as Browser WASM
  participant CKB as testnet.ckbapp.dev
  participant Router as Operator router
  participant Station as Station fnn

  Note over Router,Station: operator already opened Router to Station
  Tab->>Tab: start WASM node, passkey
  Tab->>Router: connectPeer over WSS
  Tab->>CKB: fund the browser node's address
  Tab->>Router: openChannel
  Router->>CKB: funding tx
  Note over Tab,Router: channel ready, player balance is outbound
  Tab->>Station: POST /api/invoices
  Note over Station: newInvoice on the station RPC
  Station-->>Tab: invoice address, trampoline allowed
  Tab->>Router: sendPayment, trampoline_hops = router
  Router->>Station: forward TLC
  Note over Station: node holds the preimage, settles
  Station-->>Tab: invoice Paid
```

Each tick (default 0.01 CKB every 5 seconds) repeats the invoice and `sendPayment`. The browser only pays. The station only receives.

## 2. DualDive

One `fnn` on the relay laptop. `ckb.rpc_url` is `https://testnet.ckbapp.dev/`. There is no local CKB node and no second Fiber node. `FiberHub` in `relay/src/fiber.ts` dials that fnn at `FIBER_NODE_RELAY_URL`.

Each tab runs `fiber-js`. JoyID signs the funding transaction. The CKB key is not given to the WASM node. The browser opens one channel to the relay. The relay accepts and locks about 500 CKB on its side so the player has inbound liquidity for the payout. The player locks enough outbound to pay the stake, plus the 100 CKB V2 reserve.

The hold invoices are created on the relay, not on the browsers. The relay holds both preimages. Each browser pays the invoice for its seat. A player cannot `cancel_invoice` those holds. That call exists only on the node that created them.

```mermaid
sequenceDiagram
  participant A as Browser A
  participant CKB as testnet.ckbapp.dev
  participant R as Relay fnn
  participant B as Browser B

  A->>CKB: JoyID signs the funding tx
  A->>R: openChannel
  R->>R: accept, lock about 500 CKB inbound
  B->>R: openChannel
  R->>R: accept, lock about 500 CKB inbound
  Note over R: preimageA and preimageB stay here
  R->>R: new_invoice hash A, hash B
  A->>R: sendPayment of invoice A
  B->>R: sendPayment of invoice B
  Note over R: both Received, stakes held on the relay
  Note over A,B: game ends, A won
  R->>R: settle invoice B
  Note over R: B's stake is now relay balance
  R->>R: cancel invoice A
  Note over A: A's own stake returns
  R->>A: sendPayment of B's stake
```

A draw cancels both invoices. Neither preimage is revealed. Each stake returns on the channel that paid it. The earlier player-to-player version is `docs/hold-invoice-mechanics.md`.

## 3. Who locks the 500 CKB

The 500 CKB is channel capacity, not a miner fee. Public peers bottle and bracer require the opener to fund at least that much. This relay is the peer, so it can accept a smaller open from the player. It still fronts about 500 CKB of its own CKB on each channel so a payout has inbound liquidity. A V2 channel also reserves 100 CKB on each side. That reserve is not payable and comes back on close.

```mermaid
flowchart TD
  open["Player opens a channel to the relay fnn"]
  open --> player["Player locks outbound stake plus the 100 CKB reserve"]
  open --> relay["Relay locks about 500 CKB, its inbound front"]
  player --> pay["Player pays the hold invoice into the relay"]
  relay --> hold["Stake sits in the relay balance until settle or cancel"]
  hold --> win["Win: relay pays the winner from that balance"]
  hold --> draw["Draw: cancel returns each stake"]
  win --> close["Cooperative close"]
  draw --> close
  close --> backP["Player's remaining local balance returns to JoyID"]
  close --> backR["Relay's remaining local balance returns to the relay"]
```

`https://testnet.ckbapp.dev/` only submits and reads the funding transaction. On a cooperative close each side's local balance, including unused reserve and unused fronted capacity, goes to that side's close script. The close fee defaults to 1,000 shannons per kilo-weight. A force close waits out the commitment delay, about four hours, then pays the same split.

## 4. What is a node, and what is public

| Piece | Who runs it | What it is |
|---|---|---|
| Browser WASM | Player's tab | A Fiber node. Opens the channel and pays the relay. JoyID signs the funding transaction. |
| Relay `fnn` | Relay laptop | The only Fiber node that creates, settles, and cancels the stake invoices, and the node that pays the winner. |
| `https://testnet.ckbapp.dev/` | Public CKB RPC | Layer 1 only. Not `new_invoice` or `send_payment`. |

A Fiber node is still required on each side of the channel. The public endpoint replaces a local CKB full node. It does not replace `fnn`.

## 5. Binary check, 16 Dec 2026

Checked on this machine (macOS, arm64) against the binaries, not the JSON-RPC stand-in in `relay/src/fiber.test.ts`.

| Check | Result | What happened |
|---|---|---|
| Install and start `fnn` on `https://testnet.ckbapp.dev/` | Pass | Portable `fnn` v0.10.1 (`d9b6bbd`, 2026-11-14) listened on `127.0.0.1:8227` and on `/ip4/0.0.0.0/tcp/8228` for TCP and WebSocket. `node_info` reported chain `0x10639e0895502b5688a6be8cf69460d76541bfa4821629d86d62ba0aae3f9606`. Two bundled testnet bootnodes were connected. The public RPC tip answered in the same session. |
| Open a minimal channel | Fail | The relay lock (`args` `0x090e03fc4d58b99dbbdf8d7862f6f1567007bab8`) has capacity `0x0` on that RPC. A 500 CKB open to bootnode `0313dcf9cf18711b1b473a78ea56222dc44dcbfdf559d24dd937a0657d3bcb108f` returned a temporary channel id, then fnn logged `Failed to fund channel: Failed to build CKB tx: balance capacity error: capacity not enough: need more capacity, value=500.00000274`. A 100 CKB open to the other bootnode stayed in `NegotiatingFunding` with `OUR_INIT_SENT\|INIT_SENT` and no `failure_detail`. |
| fiber-js boots in a browser and links to that fnn | Pass | `@nervosnetwork/fiber-js` 0.10.1 started two nodes in a page served with COOP/COEP (`crossOriginIsolated` true). Both reported the same chain hash. The relay's `list_peers` then showed both over WebSocket from `127.0.0.1` (`0327cbcb…` and `0277b305…`). |
| A pays the relay, B pays the relay, the relay pays A | Fail | Both browser nodes called `send_payment` on a 0.01 CKB invoice created by the local fnn. fnn then called `send_payment` back toward the first browser node. Each call returned `Failed to build route, Insufficient balance: max outbound liquidity 0 is insufficient, required amount: 1000000`. No channel balance moved. |

The blocker for the live loop is testnet CKB on the relay lock. fnn itself installed, started, and accepted the browser peers. The custodial hub in `relay/src/fiber.ts` is unchanged: it still dials one fnn, and the suite still passes against the stand-in.
