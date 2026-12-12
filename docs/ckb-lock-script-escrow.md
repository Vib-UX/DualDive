# CKB lock-script escrow

This is a design for the stake, not the path `FiberHub` runs today. The live path is two Fiber hold invoices (`docs/hold-invoice-mechanics.md`). Those invoices are spendable by `cancel_invoice` on the node that created them. This design moves the stake into a CKB cell whose lock script is the only spend path.

The relay still picks the winner by revealing a preimage. It does not hold the coins, and it cannot send them anywhere except to the winner committed in the cell.

## Cell

One funding transaction consumes two inputs, one from each player, and creates one escrow cell. Capacity is `stakeA + stakeB` plus a small fee budget. The lock script is the escrow. The type script is empty. Cell data is empty. Every rule is in the lock args so the spend does not depend on a second lookup.

Args, fixed width:

| Field | Bytes | Role |
|---|---|---|
| `script_hash_A` | 32 | A's personal lock. Win output if preimage A opens the cell. Refund output for A's stake. |
| `script_hash_B` | 32 | Same for B. |
| `sha256_A` | 32 | `sha256(preimageA)`. Same hash Fiber uses (`hash_algorithm: sha256`), not CKB's default blake2b. |
| `sha256_B` | 32 | `sha256(preimageB)`. |
| `timeout` | 8 | Absolute median-time, seconds. Refund `since` must reach this. |
| `stake_A`, `stake_B`, `fee_budget` | 8 each | Shannons. Outputs may drop at most `fee_budget` below the input capacity. The difference is the miner fee. |

The relay generates both 32-byte preimages and publishes only the hashes. Players fund against those hashes. A pair of cells is the same contract split in two: claim requires both inputs, and each refund input pays its own owner. One cell is enough, because the refund branch does not need a second signature.

## Spend rules

Two branches. The witness starts with a tag.

**Claim.** Tag `0` and a 32-byte preimage. The script checks `sha256(preimage)` against `sha256_A` or `sha256_B`. The transaction has one value output. That output's lock script hash is the matching player. Its capacity is at least `stake_A + stake_B - fee_budget`. No other output is allowed, so the fee cannot be redirected. This branch does not check `since`. Before `timeout` it is the only branch the chain will accept, because the refund branch sets `since` and is not yet valid.

**Refund.** Tag `1`, no preimage. The escrow input's `since` is absolute median-time and `since >= timeout`. [RFC 0017](https://github.com/nervosnetwork/rfcs/blob/master/rfcs/0017-tx-valid-since/0017-tx-valid-since.md): `since` is a minimum. The node rejects the transaction until the chain's median time has reached it. Two outputs, locks `script_hash_A` and `script_hash_B`, capacities at least each stake minus a share of `fee_budget`. Either player, or anyone else, can build and broadcast this transaction. The script pins the outputs, so the broadcaster cannot choose a destination.

`since` cannot close the claim branch. It only delays the refund. After `timeout`, a revealed preimage and a refund transaction race. If the relay has published nothing, the claim branch has no witness that passes, and the refund is the only spend. Players broadcast the refund as soon as median time passes `timeout`. A preimage that appears later is a double-spend attempt against that refund, not a third destination.

CKB has no `OP_CHECKLOCKTIMEVERIFY` or `OP_CHECKSEQUENCEVERIFY`. Absolute `since` is the CLTV analogue: a deadline both players share, written into the args before funding. Relative `since` is the CSV analogue: a delay measured from the block that committed the input. Relative time is the wrong clock here. The two funding inputs can confirm in different blocks, and a relative window would open the refunds at different heights. Fiber TLC expiry is a third clock. It fails a channel HTLC. It does not spend this cell.

## Fiber is the signal, not the vault

Channel capacity sits under Fiber's channel lock. This script cannot see it. Each player withdraws `stake` from their channel to a cell under their own lock, then signs the funding transaction that spends that cell into the escrow lock. The channel peer co-signs the withdrawal. The peer never receives the stake and is not a key in the escrow args.

The hold invoice remains a message:

- `new_invoice` with `payment_hash` and no preimage publishes the same hash that is about to be written into the args. The other node can pay it or ignore it. Payment is not required for the cell to exist.
- The relay delivers the winning preimage as the body of `settle_invoice`, or as a plain message if the invoice was never paid. The L1 claim uses that preimage in the witness. Settling the invoice does not move the escrow.
- `cancel_invoice` fails a TLC inside one node. It has no input that spends the escrow cell. A cancelled invoice leaves the cell where it is.

So the invoice API is how the two nodes and the relay agree on hashes and how the winner learns the preimage. The lock script is how the coins move.

## Trust

The relay is a judge. It is not a custodian.

A correct relay reveals the winner's preimage and nothing else. The winner's channel or wallet is credited only by the claim transaction, which pays `script_hash` of that player.

A silent or crashed relay reveals nothing. Neither player has a preimage. After `timeout`, the refund branch returns each stake. The worst case of relay failure is delay, bounded by the median-time lock, then a full refund.

The script never checks a signature from the relay. Publishing the preimage is the whole of the relay's authority.

## What a malicious relay can do

- Reveal `preimageA` or `preimageB`. That pays the matching player both stakes. A relay that lies about the game awards the wrong player. That is a bad judgment. The destination is still one of the two locks frozen in the args.
- Reveal neither. Both players refund after `timeout`.
- Reveal after `timeout`. It races a refund the players can already have in the mempool. It does not create a new output lock.

It cannot pay itself, pay a third lock, change `timeout`, change the stakes, drop one side, or cancel a cell. It does not have a `cancel_invoice` equivalent against the script. It cannot sign a transaction the script rejects, and every transaction it can make the script accept pays A or B in the committed amounts.

## What a player can no longer do

The mid-game cancel on the invoice design works because `cancel_invoice` takes only `payment_hash`, and the creating node is allowed to call it. The caller's own TLC is failed and their stake returns, while the counterparty's coins sit until TLC expiry. See `docs/hold-invoice-mechanics.md`.

There is no such method on the cell. A player who is losing can submit any transaction they want. The script rejects a spend with the wrong preimage, a spend with no preimage before `timeout`, and a spend whose output lock is not the committed winner or the committed refund pair. Their signature is not an input to the lock. Refusing to cooperate does not open the cell. The other player, given the preimage, broadcasts the claim alone.

## (a) Happy path

```mermaid
sequenceDiagram
  participant Relay
  participant A as Player A
  participant B as Player B
  participant L1 as CKB cell

  Note over Relay: keeps preimageA, preimageB
  Relay->>A: sha256_A, sha256_B, timeout
  Relay->>B: sha256_A, sha256_B, timeout
  A->>A: withdraw stake from Fiber channel
  B->>B: withdraw stake from Fiber channel
  A->>L1: fund input, own lock
  B->>L1: fund input, own lock
  Note over L1: one cell, escrow lock, both stakes
  Note over A,B: game plays, invoices only carry hashes
  Relay->>A: reveal preimageA
  A->>L1: claim witness preimageA
  Note over L1: sha256 matches sha256_A
  L1->>A: one output, script_hash_A, both stakes
```

## (b) Timeout refund

```mermaid
sequenceDiagram
  participant Relay
  participant A as Player A
  participant B as Player B
  participant L1 as CKB cell

  Note over L1: funded, both stakes locked
  Note over Relay: silent or crashed, no preimage
  Note over A,B: claim branch has no valid witness
  Note over L1: median time reaches timeout
  A->>L1: refund, since >= timeout
  Note over L1: outputs pinned by args
  L1->>A: stake_A to script_hash_A
  L1->>B: stake_B to script_hash_B
```

B can broadcast the same refund. The second transaction dies as a double spend of the same cell.

## (c) Why cancel worked before

```mermaid
sequenceDiagram
  participant A as Player A
  participant Fiber as A's Fiber node
  participant L1 as Escrow lock

  Note over A,Fiber: two hold invoices
  A->>Fiber: cancel_invoice(payment_hash)
  Fiber-->>A: A's TLC fails, A's stake returns
  Note over Fiber: B's coins stay held until TLC expiry

  Note over A,L1: one escrow cell
  A->>L1: spend with no preimage, before timeout
  L1-->>A: script reject
  Note over L1: no cancel method, cell unchanged
```

On the invoice path the node owner is an authorized caller of `cancel_invoice`, and cancel does not need the preimage. On this path the owner is not a caller. The script is the door. Before `timeout` the only witness that opens it is a preimage the relay has not given to the player who is losing.
