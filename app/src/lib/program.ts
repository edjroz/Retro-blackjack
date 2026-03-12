import { Program, AnchorProvider } from "@coral-xyz/anchor";
import { PublicKey } from "@solana/web3.js";
import type { Blackjack } from "../idl/blackjack";
import IDL from "../idl/blackjack.json";
import { PROGRAM_ID } from "./constants";

export function getProgram(provider: AnchorProvider): Program<Blackjack> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return new Program(IDL as any, provider) as unknown as Program<Blackjack>;
}

export function deriveHouseConfigPda(): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("house_config")],
    PROGRAM_ID
  );
}

export function deriveHouseVaultPda(): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("house_vault")],
    PROGRAM_ID
  );
}

export function deriveGamePda(
  player: PublicKey,
  gameId: Buffer
): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("game"), player.toBuffer(), gameId],
    PROGRAM_ID
  );
}

export function deriveSessionPda(
  player: PublicKey,
  delegate: PublicKey
): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("session"), player.toBuffer(), delegate.toBuffer()],
    PROGRAM_ID
  );
}

export function derivePlayerEscrowPda(
  player: PublicKey
): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("player_escrow"), player.toBuffer()],
    PROGRAM_ID
  );
}
