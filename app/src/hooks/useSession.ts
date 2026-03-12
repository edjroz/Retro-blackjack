import { useState, useCallback } from "react";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { AnchorProvider, BN } from "@coral-xyz/anchor";
import { Keypair, SystemProgram, PublicKey } from "@solana/web3.js";
import { getProgram, deriveSessionPda } from "../lib/program";

export function useSession() {
  const { connection } = useConnection();
  const wallet = useWallet();
  const [sessionKeypair, setSessionKeypair] = useState<Keypair | null>(null);
  const [sessionPda, setSessionPda] = useState<PublicKey | null>(null);
  const [hasActiveSession, setHasActiveSession] = useState(false);

  const getProvider = useCallback(() => {
    if (!wallet.publicKey || !wallet.signTransaction || !wallet.signAllTransactions) {
      throw new Error("Wallet not connected");
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return new AnchorProvider(connection, wallet as any, {
      commitment: "confirmed",
    });
  }, [connection, wallet]);

  const createSession = useCallback(
    async (validMinutes = 120): Promise<{ keypair: Keypair; pda: PublicKey; tx: string }> => {
      const provider = getProvider();
      const program = getProgram(provider);
      const playerKey = provider.wallet.publicKey;

      const ephemeral = Keypair.generate();
      const [pda] = deriveSessionPda(playerKey, ephemeral.publicKey);

      const validUntil = Math.floor(Date.now() / 1000) + validMinutes * 60;

      const tx = await program.methods
        .createSession(new BN(validUntil))
        .accounts({
          player: playerKey,
          delegate: ephemeral.publicKey,
          session: pda,
          systemProgram: SystemProgram.programId,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        } as any)
        .rpc();

      setSessionKeypair(ephemeral);
      setSessionPda(pda);
      setHasActiveSession(true);

      return { keypair: ephemeral, pda, tx };
    },
    [getProvider]
  );

  const revokeSession = useCallback(async (): Promise<string | null> => {
    if (!sessionKeypair || !sessionPda) return null;

    const provider = getProvider();
    const program = getProgram(provider);
    const playerKey = provider.wallet.publicKey;

    const tx = await program.methods
      .revokeSession()
      .accounts({
        player: playerKey,
        session: sessionPda,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      } as any)
      .rpc();

    setSessionKeypair(null);
    setSessionPda(null);
    setHasActiveSession(false);

    return tx;
  }, [getProvider, sessionKeypair, sessionPda]);

  const clearSession = useCallback(() => {
    setSessionKeypair(null);
    setSessionPda(null);
    setHasActiveSession(false);
  }, []);

  /** Build a createSession instruction without submitting. For tx bundling. */
  const buildCreateSessionIx = useCallback(
    async (validMinutes = 120) => {
      const provider = getProvider();
      const program = getProgram(provider);
      const playerKey = provider.wallet.publicKey;

      const ephemeralKeypair = Keypair.generate();
      const [sessionPdaDerived] = deriveSessionPda(playerKey, ephemeralKeypair.publicKey);

      const validUntil = Math.floor(Date.now() / 1000) + validMinutes * 60;

      const ix = await program.methods
        .createSession(new BN(validUntil))
        .accounts({
          player: playerKey,
          delegate: ephemeralKeypair.publicKey,
          session: sessionPdaDerived,
          systemProgram: SystemProgram.programId,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        } as any)
        .instruction();

      return { ix, ephemeralKeypair, sessionPda: sessionPdaDerived };
    },
    [getProvider]
  );

  /** Commit session state after a bundled tx confirms. */
  const finalizeSession = useCallback(
    (keypair: Keypair, pda: PublicKey) => {
      setSessionKeypair(keypair);
      setSessionPda(pda);
      setHasActiveSession(true);
    },
    []
  );

  return {
    sessionKeypair,
    sessionPda,
    hasActiveSession,
    createSession,
    revokeSession,
    clearSession,
    buildCreateSessionIx,
    finalizeSession,
  };
}
