import { useState, useCallback, useEffect, useRef } from "react";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { AnchorProvider, BN } from "@coral-xyz/anchor";
import { SystemProgram, LAMPORTS_PER_SOL } from "@solana/web3.js";
import { getProgram, derivePlayerEscrowPda } from "../lib/program";

export function useEscrow() {
  const { connection } = useConnection();
  const wallet = useWallet();
  const [escrowBalance, setEscrowBalance] = useState<number>(0);
  const subscriptionRef = useRef<number | null>(null);

  const escrowPda = wallet.publicKey
    ? derivePlayerEscrowPda(wallet.publicKey)[0]
    : null;

  const getProvider = useCallback(() => {
    if (!wallet.publicKey || !wallet.signTransaction || !wallet.signAllTransactions) {
      throw new Error("Wallet not connected");
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return new AnchorProvider(connection, wallet as any, {
      commitment: "confirmed",
    });
  }, [connection, wallet]);

  const refreshEscrowBalance = useCallback(async () => {
    if (!escrowPda) {
      setEscrowBalance(0);
      return 0;
    }
    try {
      const bal = await connection.getBalance(escrowPda);
      const solBalance = bal / LAMPORTS_PER_SOL;
      setEscrowBalance(solBalance);
      return solBalance;
    } catch {
      setEscrowBalance(0);
      return 0;
    }
  }, [connection, escrowPda]);

  // Subscribe to escrow balance changes
  useEffect(() => {
    if (!escrowPda) return;

    // eslint-disable-next-line react-hooks/set-state-in-effect
    refreshEscrowBalance();

    subscriptionRef.current = connection.onAccountChange(
      escrowPda,
      (accountInfo) => {
        setEscrowBalance(accountInfo.lamports / LAMPORTS_PER_SOL);
      },
      "confirmed"
    );

    return () => {
      if (subscriptionRef.current !== null) {
        connection.removeAccountChangeListener(subscriptionRef.current);
        subscriptionRef.current = null;
      }
    };
  }, [connection, escrowPda, refreshEscrowBalance]);

  const depositEscrow = useCallback(
    async (amountSol: number): Promise<string> => {
      const provider = getProvider();
      const program = getProgram(provider);
      const playerKey = provider.wallet.publicKey;
      const [pda] = derivePlayerEscrowPda(playerKey);

      const tx = await program.methods
        .depositEscrow(new BN(Math.floor(amountSol * LAMPORTS_PER_SOL)))
        .accounts({
          player: playerKey,
          playerEscrow: pda,
          systemProgram: SystemProgram.programId,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        } as any)
        .rpc();

      await refreshEscrowBalance();
      return tx;
    },
    [getProvider, refreshEscrowBalance]
  );

  const withdrawEscrow = useCallback(
    async (amountSol: number): Promise<string> => {
      const provider = getProvider();
      const program = getProgram(provider);
      const playerKey = provider.wallet.publicKey;
      const [pda] = derivePlayerEscrowPda(playerKey);

      const tx = await program.methods
        .withdrawEscrow(new BN(Math.floor(amountSol * LAMPORTS_PER_SOL)))
        .accounts({
          player: playerKey,
          playerEscrow: pda,
          systemProgram: SystemProgram.programId,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        } as any)
        .rpc();

      await refreshEscrowBalance();
      return tx;
    },
    [getProvider, refreshEscrowBalance]
  );

  return {
    escrowPda,
    escrowBalance,
    depositEscrow,
    withdrawEscrow,
    refreshEscrowBalance,
  };
}
