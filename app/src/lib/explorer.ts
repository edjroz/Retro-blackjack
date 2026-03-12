import { RPC_URL, IS_LOCALNET } from "./constants";

export function explorerTxUrl(signature: string): string {
  if (IS_LOCALNET) {
    return `https://explorer.solana.com/tx/${signature}?cluster=custom&customUrl=${encodeURIComponent(RPC_URL)}`;
  }
  if (RPC_URL.includes("devnet")) {
    return `https://explorer.solana.com/tx/${signature}?cluster=devnet`;
  }
  return `https://explorer.solana.com/tx/${signature}`;
}
