# DualDive

**Two agents. One wait. Winner takes the prompt.**

While Cursor keeps building on both machines, DualDive opens a live battle in the IDE. You and another coder are already paying for agent time — DualDive turns that overlap into a match. Stake CKB over Fiber. Play. The winner gets paid the pot: your stake back plus theirs. That’s the cost of the prompt, settled on-channel.

## The topology

```
  Your IDE ── WASM Fiber node ════ channel ════ Relay Fiber node ════ channel ════ Their WASM ── Their IDE
       │                                                                              │
       └──────── matchmaking WebSocket (who’s waiting, moves, settlement events) ─────┘
```

Each player runs a browser/WASM Fiber node with a dual-funded channel to the relay. The relay is the hub: it matchmakes, holds both stakes during the game, and keysends the payout when someone wins. No shared custodian wallet — just Lightning-style payment channels on Nervos Fiber (CKB testnet / Fibt).

## Agents in parallel

One prompt is still cooking. So is theirs. DualDive lives in that gap:

1. You hit **Next** (or Flappy). The relay pairs you with someone else who’s waiting.
2. Both sides already have ChannelReady seats on the relay.
3. Each machine stakes the **prompt cost** of the prompt sent to the relayer into the relay over its channel (prepaid on your own prompt).
4. You battle in the sidebar / board while the agents keep working.
5. Checkmate, resign, or Flappy score ends the round. Settlement is automatic.

Solo boards (Sudoku, Maths, Mate in 1) stay local. Multiplayer chess and Flappy go through the relay.

## How Fiber settles the pot

DualDive uses the **Fiber** protocol the way Lightning uses HTLCs — commitment updates on private channels, not L1 transfers per move.

| Moment | What happens |
| --- | --- |
| **Stake** | Each player pays **1 CKB** TLC into the relay over their channel. Both stakes sit in the relay’s channel balance. |
| **Win** | Relay **keysends 2× stake** to the winner’s live peer pubkey. Sidebar: **Reward received: 2 CKB**. Loser sees **Stake paid to winner: 2 CKB**. |
| **Draw** | Relay keysends each stake back. **Stake refunded**. |

The Ledger feed is newest-first. Settlement events carry match id, amount, payment hash, and whether you won or lost — so both clients see the same pot land with clear labels, not a vague “balance change.”

## Settings

- `dualdive.relayUrl` — relay WebSocket. Default `ws://127.0.0.1:47831/ws`
- `dualdive.displayName` — name the other player sees. Blank uses the hostname.

## Requirements

- A DualDive matchmaking relay with Fiber enabled (`FIBER_NODE_RELAY_URL`)
- Local Fiber channel to that relay (battle terminal / WASM node)
- Cursor / VS Code `^1.85.0`

Build in parallel. Battle in the wait. Winner takes the prompt.
