import { ccc } from "@ckb-ccc/connector-react";

const CAMEL_TO_SNAKE: Record<string, string> = {
  cellDeps: "cell_deps",
  headerDeps: "header_deps",
  outputsData: "outputs_data",
  outPoint: "out_point",
  depType: "dep_type",
  previousOutput: "previous_output",
  txHash: "tx_hash",
  codeHash: "code_hash",
  hashType: "hash_type",
};

const SNAKE_TO_CAMEL: Record<string, string> = Object.fromEntries(
  Object.entries(CAMEL_TO_SNAKE).map(([camel, snake]) => [snake, camel]),
);

function rename(value: unknown, map: Record<string, string>): unknown {
  if (Array.isArray(value)) return value.map((item) => rename(item, map));
  if (!value || typeof value !== "object") return value;
  const next: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    const mapped = map[key] ?? key;
    let child = rename(item, map);
    if (mapped === "dep_type" && child === "depGroup") child = "dep_group";
    if (mapped === "depType" && child === "dep_group") child = "depGroup";
    next[mapped] = child;
  }
  return next;
}

export function toCccTransaction(rpcTx: unknown): unknown {
  return rename(rpcTx, SNAKE_TO_CAMEL);
}

const HASH_TYPES = ["data", "type", "data1", "data2"] as const;

export function toFiberScript(script: {
  codeHash: string;
  hashType: string;
  args: string;
}) {
  if (!script.codeHash.startsWith("0x")) {
    throw new Error("The wallet lock script has no code hash.");
  }
  if (!HASH_TYPES.includes(script.hashType as (typeof HASH_TYPES)[number])) {
    throw new Error(`Unsupported lock hash type ${script.hashType}.`);
  }
  return {
    code_hash: script.codeHash as `0x${string}`,
    hash_type: script.hashType as (typeof HASH_TYPES)[number],
    args: script.args,
  };
}

/** Keep the negotiated transaction. Copy only the witnesses the wallet filled. */
export function withWalletWitnesses(unsignedRpcTx: unknown, signed: unknown): unknown {
  const signedSnake = rename(signed, CAMEL_TO_SNAKE) as { witnesses?: unknown };
  const original = structuredClone(unsignedRpcTx) as { witnesses?: unknown };
  if (!signedSnake.witnesses) {
    throw new Error("The wallet returned a transaction without witnesses.");
  }
  original.witnesses = signedSnake.witnesses;
  return original;
}

export async function walletFundingParts(signer: ccc.Signer) {
  const address = await signer.getRecommendedAddressObj();
  if (!address?.script) throw new Error("The wallet did not return a lock script.");
  const script = toFiberScript(address.script);
  const cellDeps: Array<{
    dep_type: string;
    out_point: { tx_hash: `0x${string}`; index: `0x${string}` };
  }> = [];
  for (const name of Object.values(ccc.KnownScript)) {
    try {
      const info = await signer.client.getKnownScript(name);
      if (
        info.codeHash.toLowerCase() !== script.code_hash.toLowerCase() ||
        info.hashType !== script.hash_type
      ) {
        continue;
      }
      for (const dep of info.cellDeps) {
        const index = typeof dep.cellDep.outPoint.index === "bigint"
          ? dep.cellDep.outPoint.index
          : BigInt(dep.cellDep.outPoint.index);
        if (!dep.cellDep.outPoint.txHash.startsWith("0x")) continue;
        cellDeps.push({
          dep_type: dep.cellDep.depType === "depGroup" ? "dep_group" : "code",
          out_point: {
            tx_hash: dep.cellDep.outPoint.txHash,
            index: `0x${index.toString(16)}`,
          },
        });
      }
      break;
    } catch {
      // Try the next known script.
    }
  }
  if (cellDeps.length === 0) {
    throw new Error("No cell deps were found for this wallet lock.");
  }
  return { script, cellDeps, address: address.toString() };
}
