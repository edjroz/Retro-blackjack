import { PublicKey } from "@solana/web3.js";

export const PROGRAM_ID = new PublicKey(
  "ArqiuxBv1qrCCnaRZJuZYwuSsFwC54Rqat9RvkYZBGrk"
);

export const RPC_URL =
  import.meta.env.VITE_RPC_URL || "http://127.0.0.1:8899";

export const IS_LOCALNET =
  RPC_URL.includes("127.0.0.1") || RPC_URL.includes("localhost");

// Retro color palettes
export const PALETTES = {
  classic: {
    lightest: "#9bbc0f",
    light: "#8bac0f",
    dark: "#306230",
    darkest: "#0f380f",
  },
  pocket: {
    lightest: "#c4cfa1",
    light: "#8b956d",
    dark: "#4d533c",
    darkest: "#1f1f1f",
  },
  light: {
    lightest: "#f5e6c8",
    light: "#c9b48a",
    dark: "#7b6b3a",
    darkest: "#3a2e1a",
  },
  neon: {
    lightest: "#00ff41",
    light: "#00cc33",
    dark: "#008f11",
    darkest: "#003b00",
  },
  teal: {
    lightest: "#a0f0e0",
    light: "#60c8b8",
    dark: "#207068",
    darkest: "#0a3030",
  },
} as const;

export type PaletteName = keyof typeof PALETTES;
