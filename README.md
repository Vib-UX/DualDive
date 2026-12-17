# DualDive

DualDive p2p games inside agentic sessions.

## Fiber stakes

Two people are waiting on an agent. One is in Cursor, the other in Claude. They play chess or flappy for the same CKB amount. The stake sits on the relay's Fiber node until the game ends, and the payout does not wait on a CKB block.

Each player's tab runs a `fiber-js` node and opens a channel to one native `fnn` on the relay. That node uses the public CKB RPC `https://testnet.ckbapp.dev/` and does not need a local CKB full node. The relay fronts the inbound side of each channel. At the start of a match the relay creates two hold invoices (`new_invoice` with `payment_hash` and `hash_algorithm: sha256`, no preimage) and keeps both preimages. Each player pays their invoice into the relay.

- A win settles the invoice the loser paid, so that stake stays on the relay, cancels the invoice the winner paid, so their own stake returns, then `send_payment` pays the captured stake from the relay balance.
- A draw calls `cancel_invoice` on both. Both stakes return.

The players cannot cancel these invoices. The invoices live on the relay. If the relay loses the preimages, the funds stay locked until the invoices expire.

```text
FIBER_NODE_RELAY_URL=http://127.0.0.1:8227
FIBER_CKB_RPC_URL=https://testnet.ckbapp.dev/
FIBER_CURRENCY=Fibt
FIBER_STAKE_SHANNONS=10000000000
```

`10000000000` shannons is 100 CKB. `Fibt` is the Fiber testnet currency. `FIBER_CKB_RPC_URL` is what `fnn`'s `ckb.rpc_url` should use. The hub dials `FIBER_NODE_RELAY_URL` only. Without that URL, play stays open and no invoice is created. The flow is drawn in `docs/channel-funding-flow.md`.

The relay suite covers this with a JSON-RPC stand-in. A live check of fnn 0.10.1 and fiber-js 0.10.1 is recorded in that doc: the node starts against the public RPC, and the browser nodes link to it, but a channel cannot open until the relay lock holds testnet CKB. Until then the payment loop has no outbound liquidity.

## Earlier share escrow

Each player deposits the share token they prefer into `ShareEscrow`. Both sides name the same dollar size. Atlas decides how many shares that dollar size is. Chess or Flappy decides who receives both piles.

### Which share

Each player can lock a different token. Atlas sizes both piles to the same dollar amount. The game names the winner.

### Atlas workflow

`lock` is the only call that reads Atlas. A SingleFeed answers through `latestRoundData()`. A MultiFeed id answers through `fetchCompact` and [`FeedCodec.decode`](https://github.com/oracle-atlas/push-oracle-interfaces/blob/main/src/libraries/FeedCodec.sol). A zero answer, or an update older than `maxPriceAge`, reverts. The share count for each side is `usdStake * 10^tokenDecimals / (price * 10^(18 - priceDecimals))`.

```mermaid
sequenceDiagram
  participant Owner
  participant A as Player A
  participant B as Player B
  participant Escrow as ShareEscrow
  participant Atlas
  participant Settler

  Owner->>Escrow: setSingleFeed(NVDAB, feed)
  Owner->>Escrow: setMultiFeed(TSLAB, feed, 0x000003a5)
  A->>Escrow: deposit(NVDAB)
  B->>Escrow: deposit(TSLAB)

  Settler->>Escrow: lock(betId, A, B, NVDAB, TSLAB, $100)
  Escrow->>Atlas: latestRoundData()
  Atlas-->>Escrow: NVDAB = $200
  Escrow->>Atlas: fetchCompact(0x000003a5)
  Atlas-->>Escrow: TSLAB = $400
  Note over Escrow: freeze 0.5 NVDAB and 0.25 TSLAB

  Note over Settler: Chess or Flappy names the winner

  alt A wins
    Settler->>Escrow: settle(betId, AWins)
    Note over Escrow: A is credited 0.5 NVDAB and 0.25 TSLAB
  else B wins
    Settler->>Escrow: settle(betId, BWins)
    Note over Escrow: B is credited both piles
  else Draw
    Settler->>Escrow: settle(betId, Draw)
    Note over Escrow: A gets 0.5 NVDAB back, B gets 0.25 TSLAB back
  end
  Note over Escrow: settle does not read Atlas
```

Each player can lock a different stock. Atlas sizes both piles to the same dollar amount. Chess or Flappy names the winner, and `settle` pays both piles from that result without reading Atlas again.

Nvidia against Tesla is the clip example. Each side stakes $100. Player A locks Nvidia at $200 → 0.5 NVDAB. Player B locks Tesla at $400 → 0.25 TSLAB. Those piles are the same $100.

### Live NVDAB vs XAUt on BSC testnet

The deployed escrow is [`0xda4c60592E42DCC2AED553c38D1F8B517d89e3c7`](https://testnet.bscscan.com/address/0xda4c60592E42DCC2AED553c38D1F8B517d89e3c7) ([Sourcify](https://repo.sourcify.dev/contracts/full_match/97/0xda4c60592E42DCC2AED553c38D1F8B517d89e3c7/)). Player A held NVDAB only. Player B held XAUt only. Both sides locked **$1**. Atlas priced NVDAB at **$150.9896** and XAUt at **$3563.3091**, so the escrow froze **0.00662297 NVDAB** and **0.00028064 XAUt**. A won the match, so `settle` credited both piles to A.

| | |
|---|---|
| betId | `0x242dacb2fd43320c626005ebe7f9f4c8aef45b918dc83f3376706b761464def6` |
| Player A (NVDAB) | [`0xC144dEB94B6E27d903d4D0931A09A40A04f4A113`](https://testnet.bscscan.com/address/0xC144dEB94B6E27d903d4D0931A09A40A04f4A113) |
| Player B (XAUt) | [`0x5278754c5d899B646a15f9BC481989272bA50B68`](https://testnet.bscscan.com/address/0x5278754c5d899B646a15f9BC481989272bA50B68) |
| [`lock`](https://testnet.bscscan.com/tx/0x614e3670741c5433be109ac91b4280105d0655dea0da5baf28ed9b1592da5ab7) | block 144992414 · `Locked` · stakeA 6622971130203664 · stakeB 280638017998441 · priceA 150989635971619999510 · priceB 3563309088099219497900 |
| [`settle`](https://testnet.bscscan.com/tx/0x3916c65ad6d812be0b4a4c942db20671c07349366008f98678647189ab823ad8) | block 144992825 · `Settled(AWins)` · A credited both frozen piles |

```text
lock  0x614e3670741c5433be109ac91b4280105d0655dea0da5baf28ed9b1592da5ab7
      Locked(betId, A, B, NVDAB, XAUt, 0.00662297e18, 0.00028064e18, $150.9896e18, $3563.3091e18)

settle 0x3916c65ad6d812be0b4a4c942db20671c07349366008f98678647189ab823ad8
      Settled(betId, AWins, stakeA, stakeB)
      A free balance += stakeA NVDAB + stakeB XAUt
```

## Live Test Transactions

Testnet CKB transactions from 16 Dec 2026, read from `https://testnet.ckbapp.dev/`.

| Purpose | Transaction |
|---|---|
| Channel close, player A | [`0x36f7115f333089daa7ce7566371a3717f418d30a97b3cb83280854cee1fe3ef2`](https://testnet.ckbexplorer.com/transaction/0x36f7115f333089daa7ce7566371a3717f418d30a97b3cb83280854cee1fe3ef2) |
| Channel close, player B | [`0xe8a7e47a14ec5897bd3e62668c94033d55eca7ae10733331e1e98d12db5795fd`](https://testnet.ckbexplorer.com/transaction/0xe8a7e47a14ec5897bd3e62668c94033d55eca7ae10733331e1e98d12db5795fd) |
| Top-up, 1,200 CKB from the relay to player B | [`0xdde1108464e761f8c42bd60a46d1e3b5437fb8f14cbd81a01d253730984addfc`](https://testnet.ckbexplorer.com/transaction/0xdde1108464e761f8c42bd60a46d1e3b5437fb8f14cbd81a01d253730984addfc) |
| Dual-funded open for A, 3,000 CKB each side | [`0x2cdafcdd6ffa88afeeeb0ddde74bc47f9dec1e1503ffa5465edb74386ba15a44`](https://testnet.ckbexplorer.com/transaction/0x2cdafcdd6ffa88afeeeb0ddde74bc47f9dec1e1503ffa5465edb74386ba15a44) |
| Dual-funded open for B, 3,000 CKB each side | [`0xcf81e87d9fbb201adf83b15fabd9d7de365a472a9ef8f201f7ef10c2bdf7b67f`](https://testnet.ckbexplorer.com/transaction/0xcf81e87d9fbb201adf83b15fabd9d7de365a472a9ef8f201f7ef10c2bdf7b67f) |
