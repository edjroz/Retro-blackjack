import { useState, useCallback, useEffect, useRef } from "react";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { AnchorProvider, BN } from "@coral-xyz/anchor";
import { SystemProgram, LAMPORTS_PER_SOL } from "@solana/web3.js";
import { getProgram, deriveHouseConfigPda, deriveHouseVaultPda } from "../lib/program";

export function useHouseConfig() {
  const { connection } = useConnection();
  const wallet = useWallet();
  const [isReady, setIsReady] = useState(false);
  const [isInitializing, setIsInitializing] = useState(false);
  const [houseVaultBalance, setHouseVaultBalance] = useState<number>(0);
  const subscriptionRef = useRef<number | null>(null);

  const [houseVaultPda] = deriveHouseVaultPda();

  const getProvider = useCallback(() => {
    if (!wallet.publicKey || !wallet.signTransaction || !wallet.signAllTransactions) {
      throw new Error("Wallet not connected");
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return new AnchorProvider(connection, wallet as any, {
      commitment: "confirmed",
    });
  }, [connection, wallet]);

  const refreshHouseBalance = useCallback(async () => {
    try {
      const bal = await connection.getBalance(houseVaultPda);
      setHouseVaultBalance(bal / LAMPORTS_PER_SOL);
    } catch {
      // keep previous balance
    }
  }, [connection, houseVaultPda]);

  // Subscribe to house vault balance changes
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    refreshHouseBalance();

    subscriptionRef.current = connection.onAccountChange(
      houseVaultPda,
      (accountInfo) => {
        setHouseVaultBalance(accountInfo.lamports / LAMPORTS_PER_SOL);
      },
      "confirmed"
    );

    return () => {
      if (subscriptionRef.current !== null) {
        connection.removeAccountChangeListener(subscriptionRef.current);
        subscriptionRef.current = null;
      }
    };
  }, [connection, houseVaultPda, refreshHouseBalance]);

  const ensureHouseConfig = useCallback(async () => {
    if (!wallet.publicKey || !wallet.signTransaction || !wallet.signAllTransactions) return false;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const provider = new AnchorProvider(connection, wallet as any, {
      commitment: "confirmed",
    });
    const program = getProgram(provider);
    const [houseConfigPda] = deriveHouseConfigPda();

    try {
      await program.account.houseConfig.fetch(houseConfigPda);
      setIsReady(true);
      return true;
    } catch {
      // House config doesn't exist, create it
      setIsInitializing(true);
      try {
        const minBet = 0.001 * LAMPORTS_PER_SOL;
        const maxBet = 100 * LAMPORTS_PER_SOL;

        await program.methods
          .initHouse(new BN(minBet), new BN(maxBet))
          .accounts({
            authority: wallet.publicKey,
            houseConfig: houseConfigPda,
            houseVault: houseVaultPda,
            systemProgram: SystemProgram.programId,
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          } as any)
          .rpc();

        setIsReady(true);
        return true;
      } catch (e: unknown) {
        console.error("Failed to init house config:", e);
        return false;
      } finally {
        setIsInitializing(false);
      }
    }
  }, [connection, wallet, houseVaultPda]);

  const tipHouse = useCallback(
    async (amountSol: number): Promise<string> => {
      const provider = getProvider();
      const program = getProgram(provider);
      const playerKey = provider.wallet.publicKey;

      const tx = await program.methods
        .deposit(new BN(Math.floor(amountSol * LAMPORTS_PER_SOL)))
        .accounts({
          depositor: playerKey,
          houseVault: houseVaultPda,
          systemProgram: SystemProgram.programId,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        } as any)
        .rpc();

      await refreshHouseBalance();
      return tx;
    },
    [getProvider, houseVaultPda, refreshHouseBalance]
  );

  return { ensureHouseConfig, isReady, isInitializing, houseVaultBalance, refreshHouseBalance, tipHouse };
}
