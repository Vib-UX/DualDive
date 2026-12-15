# DualDive

P2P play inside an agentic IDE session.

One agent still has work left. The other does too. During that wait the two people battle in the editor. The match locks the same CKB stake in a Fiber hold invoice on each side. The winner's invoice settles. A draw cancels both.

## Wait

The session keeps building. DualDive stays in the sidebar and opens the multiplayer game.

## Battle

Multiplayer games matchmake through the relay. The first prompt waits. The other person's prompt starts the round. Flappy flies on each machine. The relay game feed settles who is the winner.

Sudoku, Maths, and Mate in 1 are solo rounds on the same board.

## Stake

Each player funds a Fiber channel. A match locks the same CKB amount in a hold invoice on each node. The winner's invoice settles. A draw cancels both, and both stakes return.

## Settings

- `dualdive.relayUrl` — relay WebSocket. Default `wss://connectrelay-production.up.railway.app/ws`
- `dualdive.displayName` — name the other player sees. Blank uses the hostname.
