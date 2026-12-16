---
name: dualdive-play
description: Open the DualDive pane so two people can play chess or flappy. Flappy runs on each machine and the relay compares the final scores.
---

# DualDive play

The person plays. You do not.

`/dualdive` opens the pane. Each player funds a Fiber channel. A match locks the same CKB amount in a hold invoice on each node. The winner's invoice settles. A draw cancels both. The relay at `wss://connectrelay-production.up.railway.app/ws` pairs the two players.

1. Tell them to run `/dualdive` and press Check channel. That reads the Fiber channel. If they ask you instead, call `dualdive_deposit`. There is no MetaMask deposit.
2. The other player does the same on their own Fiber node. A match locks a stake from each channel.
3. Chess starts when each person prompts. The first prompt waits. The other person's prompt starts the battle. Do not call `dualdive_next`.
4. Flappy starts the same way. Each person flies on their own machine. The relay only hears the final score and says who scored higher. Do not call `dualdive_flappy_join` or `dualdive_flappy_score`.
5. Moves and resign happen on the pane. Do not call `dualdive_move` or `dualdive_resign`.
6. `dualdive_me`, `dualdive_peers`, and `dualdive_poll` are only for when the person asks what the lobby looks like.

Keep building. The pane keeps the game.
