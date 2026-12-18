/** Shared JSON-RPC client for the local Fiber relay fnn (127.0.0.1:8227). */

import { request as httpRequest } from "node:http";

export const FIBER_RPC_HOST = "127.0.0.1";
export const FIBER_RPC_PORT = 8227;

/** Match stake in shannons. Test: 1 CKB. Revert to `100n * 100_000_000n` for 100 CKB. */
export const STAKE_SHANNONS = 1n * 100_000_000n; // 1 CKB = 0x5f5e100
export const STAKE_HEX = `0x${STAKE_SHANNONS.toString(16)}`;

/** Relay invoice the player's WASM node must pay (player → relay). */
export type StakeInvoice = {
  paymentHash: string;
  invoiceAddress: string;
};

function invoiceStatusName(status: unknown): string {
  if (typeof status === "string") return status;
  if (status && typeof status === "object") {
    const obj = status as Record<string, unknown>;
    // fnn 0.10 uses { state_name: "Paid" } — never treat the key name as the value.
    if (typeof obj.state_name === "string" && obj.state_name) return obj.state_name;
    if (typeof obj.type === "string" && obj.type) return obj.type;
    if (typeof obj.status === "string" && obj.status) return obj.status;
  }
  return "";
}

function isInvoiceNotFound(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err);
  return /invoice not found/i.test(message);
}

/** True when relay list_payments already shows this hash as Success. */
async function paymentSucceeded(paymentHash: string): Promise<boolean> {
  const want = paymentHash.trim().toLowerCase();
  try {
    const listed = await fiberRpc<{
      payments?: Array<{ payment_hash?: string; status?: unknown }>;
    }>("list_payments", [{}]);
    return (listed.payments ?? []).some((row) => {
      const hash = String(row.payment_hash || "").toLowerCase();
      if (hash !== want) return false;
      const status = invoiceStatusName(row.status);
      return status === "Success" || status === "Paid";
    });
  } catch {
    return false;
  }
}

async function getPaymentStatus(paymentHash: string): Promise<string | null> {
  try {
    const row = await fiberRpc<{ status?: unknown }>("get_payment", [
      { payment_hash: paymentHash },
    ]);
    return invoiceStatusName(row.status) || null;
  } catch {
    return null;
  }
}

/**
 * Build a private-channel hop hint for the player's send_payment (player → relay).
 * Pathfinding on `public: false` channels often reports max outbound 0 without this.
 * The extension cannot pay from the player node; the WASM demo applies this hint.
 */
export async function stakeHopHintForPlayer(
  playerPubkey: string,
  relayPubkey: string,
): Promise<{
  pubkey: string;
  channel_outpoint: string;
  fee_rate: string;
  tlc_expiry_delta: string;
} | null> {
  const listed = await fiberRpc<{
    channels?: Array<{
      pubkey?: string;
      state?: { state_name?: string } | string;
      channel_outpoint?: string;
      tlc_fee_proportional_millionths?: string;
      tlc_expiry_delta?: string;
    }>;
  }>("list_channels", [{}]);
  const channels = listed.channels ?? [];
  const stateName = (state: { state_name?: string } | string | undefined) =>
    typeof state === "string" ? state : state?.state_name ?? "";
  const match =
    channels.find(
      (c) =>
        c.pubkey?.toLowerCase() === playerPubkey.toLowerCase() &&
        stateName(c.state) === "ChannelReady" &&
        c.channel_outpoint,
    ) ??
    channels.find(
      (c) =>
        c.pubkey?.toLowerCase() === playerPubkey.toLowerCase() && c.channel_outpoint,
    );
  if (!match?.channel_outpoint) return null;
  return {
    pubkey: relayPubkey.replace(/^0x/, ""),
    channel_outpoint: match.channel_outpoint,
    fee_rate: match.tlc_fee_proportional_millionths || "0x3e8",
    tlc_expiry_delta: match.tlc_expiry_delta || "0xdbba00",
  };
}

/** Create a 1 CKB stake invoice on the relay — do not keysend from the relay. */
export async function createStakeInvoice(): Promise<StakeInvoice> {
  // Fiber returns: { invoice_address, invoice: { data: { payment_hash } } }
  // — payment_hash is nested, not top-level.
  const result = await fiberRpc<{
    invoice_address?: string;
    payment_hash?: string;
    invoice?: { data?: { payment_hash?: string } };
  }>("new_invoice", [
    {
      amount: STAKE_HEX,
      currency: "Fibt",
      description: "dualdive stake",
      expiry: "0xe10",
    },
  ]);
  const invoiceAddress = String(result.invoice_address || "");
  const paymentHash = String(
    result.invoice?.data?.payment_hash || result.payment_hash || "",
  );
  if (!invoiceAddress || !paymentHash) {
    throw new Error(
      "Fiber new_invoice missing invoice_address or invoice.data.payment_hash",
    );
  }
  return { paymentHash, invoiceAddress };
}

/**
 * Poll until the player pays the relay invoice (or timeout / cancel).
 * Caps attempts so a missing invoice after fnn restart cannot spin forever.
 * "invoice not found" → check list_payments / get_payment; stop polling either way.
 */
export async function waitStakeInvoicePaid(
  paymentHash: string,
  timeoutMs = 45_000,
): Promise<"Paid" | "Timeout" | "InvoiceGone" | string> {
  const pollMs = 500;
  const maxAttempts = Math.max(1, Math.ceil(timeoutMs / pollMs));
  const deadline = Date.now() + timeoutMs;

  for (let attempt = 0; attempt < maxAttempts && Date.now() < deadline; attempt += 1) {
    try {
      const inv = await fiberRpc<{ status?: unknown }>("get_invoice", [
        { payment_hash: paymentHash },
      ]);
      const status = invoiceStatusName(inv.status);
      if (status === "Paid") return "Paid";
      if (status === "Cancelled" || status === "Expired") return status;
    } catch (err) {
      if (isInvoiceNotFound(err)) {
        // Invoice wiped (fnn restart) or already consumed — do not keep polling.
        if (await paymentSucceeded(paymentHash)) return "Paid";
        const payStatus = await getPaymentStatus(paymentHash);
        if (payStatus === "Success" || payStatus === "Paid") return "Paid";
        return "InvoiceGone";
      }
      // Transient RPC blip — keep trying until the cap.
    }
    await new Promise((r) => setTimeout(r, pollMs));
  }
  // Final confirmation before Timeout.
  if (await paymentSucceeded(paymentHash)) return "Paid";
  return "Timeout";
}

export function fiberRpc<T>(method: string, params: unknown[]): Promise<T> {
  const payload = JSON.stringify({ jsonrpc: "2.0", id: 1, method, params });
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      {
        host: FIBER_RPC_HOST,
        port: FIBER_RPC_PORT,
        path: "/",
        method: "POST",
        headers: {
          "content-type": "application/json",
          "content-length": Buffer.byteLength(payload),
        },
        timeout: 15_000,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          const raw = Buffer.concat(chunks).toString("utf8");
          if ((res.statusCode ?? 0) >= 400) {
            reject(new Error(`Fiber RPC HTTP ${res.statusCode}: ${raw.slice(0, 160)}`));
            return;
          }
          try {
            const body = JSON.parse(raw) as {
              result?: T;
              error?: { message?: string };
            };
            if (body.error) {
              reject(new Error(body.error.message || "Fiber RPC error"));
              return;
            }
            resolve(body.result as T);
          } catch (err) {
            reject(
              err instanceof Error
                ? err
                : new Error(`Fiber RPC parse failed: ${raw.slice(0, 160)}`),
            );
          }
        });
      },
    );
    req.on("timeout", () => {
      req.destroy();
      reject(new Error(`Fiber RPC timed out at ${FIBER_RPC_HOST}:${FIBER_RPC_PORT}`));
    });
    req.on("error", (err) => {
      reject(
        new Error(
          `Fiber RPC unreachable at ${FIBER_RPC_HOST}:${FIBER_RPC_PORT} (${err.message})`,
        ),
      );
    });
    req.write(payload);
    req.end();
  });
}
