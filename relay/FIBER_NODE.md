# Persistent Fiber (`fnn`) state

This directory holds the DualDive **matchmaking relay** (TypeScript) and the native **Fiber Network Node**.

## Do not delete

All `fnn` state must live under this folder — never under `/tmp` or other volatile paths:

| Path | Purpose |
|------|---------|
| `fnn`, `fnn-cli` | Portable Fiber v0.10.1 binaries |
| `config/testnet/config.yml` | Node config (RPC `127.0.0.1:8227`, P2P `8228`) |
| `data/ckb/key` | CKB funding key |
| `data/fiber/sk` | Fiber network identity |
| `data/fiber/store/` | Channel DB |
| `data/fiber/backups/` | Automatic RocksDB checkpoints |

Deleting `data/` loses identity, channels, and the ability to restore prior state.

## Start

```bash
cd /Users/btc/dualdive/relay
FIBER_SECRET_KEY_PASSWORD='connect-smoke' RUST_LOG=info \
  ./fnn -d /Users/btc/dualdive/relay/data -c /Users/btc/dualdive/relay/config/testnet/config.yml
```

Restarting the process is fine; the same `-d` path keeps identity and channels across restarts.
