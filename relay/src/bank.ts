/**
 * TODO(ckb): PlayBank used to track a USDT balance per EVM wallet.
 * The next account system reads cell capacity for a CKB address and the
 * spendable balance of that player's Fiber channel. Nothing is stored here yet.
 */

export class PlayBank {
  private readonly balances = new Map<string, bigint>();

  static open(_file?: string): PlayBank {
    return new PlayBank();
  }

  balanceOf(id = ""): bigint {
    return this.balances.get(id) ?? 0n;
  }

  setBalance(id: string, amount: bigint): void {
    this.balances.set(id, amount);
  }
}
