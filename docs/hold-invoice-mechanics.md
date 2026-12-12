# DualDive Fiber stake

> Superseded. The live stake is the custodial relay in `docs/channel-funding-flow.md`: both players pay hold invoices into one `fnn` on the relay, and the relay pays the winner from that balance. This page is the earlier player-to-player design, kept so the cancel attack is still written down.

A match locks the same CKB amount twice. Each Fiber node creates a hold invoice. The relay keeps both preimages. Each node pays the other invoice. The game result is the only thing that decides which preimage is revealed.

`new_invoice` is called with `payment_hash` and `hash_algorithm: sha256`, and without `payment_preimage`. The node stores no settle secret, so an incoming TLC stays in `Received` instead of completing. `settle_invoice` needs that preimage. `cancel_invoice` needs only the payment hash.

The relay implementation is `FiberHub` in `relay/src/fiber.ts`: `lock`, `award`, `refund`.

## 1. Two invoices

`lock` generates two 32-byte preimages, asks each node for a hold invoice, then pays each invoice from the other node. The match does not start until both invoices are `Received`.

```mermaid
sequenceDiagram
  participant Relay
  participant A as Node A
  participant B as Node B

  Note over Relay: preimageA, preimageB stay here
  Relay->>A: new_invoice(hashA)
  A-->>Relay: invoiceA Open
  Relay->>B: new_invoice(hashB)
  B-->>Relay: invoiceB Open
  Relay->>B: send_payment(invoiceA)
  B->>A: TLC for hashA
  Note over A: no preimage stored, hold
  Relay->>A: send_payment(invoiceB)
  A->>B: TLC for hashB
  Note over B: no preimage stored, hold
  A-->>Relay: invoiceA Received
  B-->>Relay: invoiceB Received
```

After this, B's stake is locked toward A, and A's stake is locked toward B. Neither channel has taken the counterparty's funds yet.

## 2. Win

`award` settles the winner's invoice and cancels the loser's. Settle stores the preimage on the winner's node and fulfills the TLC, so the loser's stake arrives in the winner's channel. Cancel rejects the other TLC, so the winner's own stake returns to the winner's channel. Both amounts end as local balance on the winner.

```mermaid
sequenceDiagram
  participant Relay
  participant W as Winner node
  participant L as Loser node

  Relay->>W: settle_invoice(hashW, preimageW)
  Note over W: sha256(preimageW) == hashW
  W->>L: fulfill TLC
  Note over W: loser's stake is now local balance
  Relay->>L: cancel_invoice(hashL)
  L->>W: fail TLC InvoiceCancelled
  Note over W: own stake returns
  Note over W: channel balance holds both stakes
```

`Paid` and `Cancelled` invoices cannot be cancelled again. Settle has to land before the loser cancels the winner's invoice.

## 3. Draw

`refund` cancels both invoices. Each held TLC fails and each stake returns to the node that paid it.

```mermaid
sequenceDiagram
  participant Relay
  participant A as Node A
  participant B as Node B

  Relay->>A: cancel_invoice(hashA)
  A->>B: fail TLC
  Note over B: B's stake returns
  Relay->>B: cancel_invoice(hashB)
  B->>A: fail TLC
  Note over A: A's stake returns
```

No preimage is revealed.

## 4. Mid-game cancel

`cancel_invoice` on a `Received` hold invoice does not ask for the preimage. The node that created the invoice can cancel it as soon as it can call its own RPC.

If A cancels A's invoice while the match is still playing:

- The TLC B sent to A is rejected. B's stake returns to B.
- A's payment is still a held TLC on B's invoice. B's node does not have `preimageB`, so B cannot call `settle_invoice`.
- That stake stays locked until the relay settles B's invoice or the hold ends. The hold ends at invoice expiry or the TLC expiry, whichever comes first. `final_expiry_delta` on `new_invoice` is at least about 160 minutes when set; the DualDive call omits it and takes the node default.

A does not collect B's stake. B does not collect A's stake unless the relay reveals `preimageB`. The attack freezes A's stake. It does not pay A.

```mermaid
sequenceDiagram
  participant Relay
  participant A as Node A
  participant B as Node B

  Note over A,B: both invoices Received, relay holds both preimages
  A->>A: cancel_invoice(hashA)
  A->>B: fail TLC
  Note over B: B's stake returns
  Note over B: A's stake still held on invoiceB
  B--xB: settle_invoice needs preimageB
  Note over Relay: preimageB is not released
  Note over B: A's stake waits for TLC or invoice expiry
```

## 5. Who can cancel

Relay-only cancel is not available.

| Call | Arguments | Gate |
|---|---|---|
| `new_invoice` | `payment_hash`, no preimage | `write("invoices")` on the creating node |
| `settle_invoice` | `payment_hash`, `payment_preimage` | same permission, plus `sha256(preimage) == payment_hash`, invoice must be `Received` |
| `cancel_invoice` | `payment_hash` only | same permission, invoice `Open`, `Received`, or `Expired` |

Sources: [Invoice module](https://www.fiber.world/docs/api-reference/payments/invoice), [Hold invoice](https://www.fiber.world/docs/concept/payments/hold-invoice), [Biscuit rules](https://www.fiber.world/docs/concept/security/biscuit-auth).

There is no `cancel_token`, no authorized pubkey, and no second role for cancel. `write("invoices")` covers create, settle, and cancel. `write` does not include `read`. A missing token on an authenticated RPC returns `-32999 Unauthorized`. Localhost RPC with no `biscuit_public_key` accepts the call with no token.

The relay can cancel or settle only by calling that node's RPC. Giving the relay a Biscuit token with `write("invoices")` does not take the same right away from the node operator. The operator holds the Biscuit private key and can mint another token. A browser node (`@nervosnetwork/fiber-js`) exposes `cancelInvoice` in the page, so the player who runs the node can cancel without the relay.

The preimage is the only cryptographic lock, and it locks settle, not cancel. The relay can refuse to reveal it. The relay cannot stop the invoice owner from failing the TLC.
