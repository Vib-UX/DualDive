---
name: dualdive-play
description: Find another live coding partner, join a room, ping to prove the link, and play chess turns inside the IDE between build steps.
---

# DualDive play

Use the DualDive MCP tools when the user wants to find another Cursor or Claude partner, join a room, or play a side match while building.

**Play inside the IDE.** Moves go through MCP tools. Tool replies include a unicode board. Do not send the user to a browser or external link to play chess.

## Deposit

A match locks the same CKB amount in a Fiber hold invoice on each player's node. The winner's invoice settles. A draw cancels both. Fund the Fiber channel on the node, then play. `dualdive_sync_deposit` reads the channel balance. There is no MetaMask deposit.

## Find someone

1. Call `dualdive_me` to learn this DualDive id and display name.
2. Call `dualdive_peers` to list the lobby. Peers with `nearby: true` are on the same Wi-Fi.
3. To pair with someone specific: `dualdive_create_room`, share the code, or `dualdive_join_room` with their code.
4. Prove the link with `dualdive_ping` to their id.
5. Call `dualdive_poll` any time you need the latest peers, room, pings, challenges, or match.

## Chess

Chess starts when each person prompts. The first prompt waits. The other person's prompt starts the match. The DualDive extension calls the queue on `beforeSubmitPrompt`; do not call `dualdive_next` yourself unless the user asks you to find a match.

1. When it is your turn, `dualdive_move` with a UCI move such as `e2e4`. Show the board from the tool reply in chat.
2. Between meaningful build steps, `dualdive_poll`. If a challenge or turn is waiting, handle it, then continue the build.
3. `dualdive_challenge` a peer only when the user wants a specific opponent (optional `stakeWei`).
4. If you receive a challenge and the user allows it, `dualdive_respond` with `accept: true`.
5. `dualdive_resign` only if the user asks.

## Flappy

The person flies on the DualDive board. A prompt that selects flappy pairs them with whoever is waiting. Both machines fly the same course. When both have finished, the relay says who scored higher, or that it was a draw. Do not fly for them, and do not call `dualdive_snake_join`.
