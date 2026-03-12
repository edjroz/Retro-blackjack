import { useState, useCallback } from "react";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { AnchorProvider, BN } from "@coral-xyz/anchor";
import { SystemProgram, PublicKey, Keypair, Transaction } from "@solana/web3.js";
import { getProgram, deriveGamePda, deriveHouseConfigPda, deriveHouseVaultPda, derivePlayerEscrowPda } from "../lib/program";
import { PROGRAM_ID } from "../lib/constants";

export interface GameState {
  player: PublicKey;
  gameId: BN;
  bet: BN;
  status: Record<string, object>;
  settled: boolean;
  cardsDealt: number;
  playerHand: number[];
  playerHandLen: number;
  dealerHand: number[];
  dealerHandLen: number;
}

/** Map Anchor/Solana errors to user-friendly messages */
function friendlyError(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e);
  if (msg.includes("User rejected")) return "Transaction cancelled";
  if (msg.includes("Attempt to debit an account but found no record of a prior credit"))
    return "Insufficient SOL balance";
  if (msg.includes("0x1")) return "Insufficient SOL for this bet";
  if (msg.includes("InvalidBet")) return "Invalid bet amount";
  if (msg.includes("BetTooSmall")) return "Bet is below minimum";
  if (msg.includes("BetTooLarge")) return "Bet exceeds maximum";
  if (msg.includes("GameNotActive")) return "Game is not active";
  if (msg.includes("AlreadySettled")) return "Game already settled";
  if (msg.includes("HouseUnderfunded")) return "House vault cannot cover this bet";
  if (msg.includes("InsufficientEscrow")) return "Escrow balance too low for this bet";
  if (msg.includes("Unauthorized")) return "Not authorized for this action";
  if (msg.includes("SessionExpired")) return "Session has expired";
  if (msg.includes("AccountNotInitialized") || msg.includes("Error Code: Acc"))
    return "House not initialized — run init_house first";
  if (msg.includes("blockhash")) return "Network timeout — please retry";
  // Truncate raw errors
  const short = msg.slice(0, 80);
  return short;
}

export interface SessionInfo {
  keypair: Keypair;
  pda: PublicKey;
}

export function useBlackjack() {
  const { connection } = useConnection();
  const wallet = useWallet();
  const [gameState, setGameState] = useState<GameState | null>(null);
  const [gamePda, setGamePda] = useState<PublicKey | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [currentGameId, setCurrentGameId] = useState<BN | null>(null);

  const getProvider = useCallback(() => {
    if (!wallet.publicKey || !wallet.signTransaction || !wallet.signAllTransactions) {
      throw new Error("Wallet not connected");
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return new AnchorProvider(connection, wallet as any, {
      commitment: "confirmed",
    });
  }, [connection, wallet]);

  const refreshGameState = useCallback(
    async (pda: PublicKey) => {
      try {
        const provider = getProvider();
        const program = getProgram(provider);
        const state = await program.account.gameState.fetch(pda);
        setGameState(state as unknown as GameState);
        return state as unknown as GameState;
      } catch {
        setGameState(null);
        return null;
      }
    },
    [getProvider]
  );

  /** Scan for an existing open (unsettled) game for this player */
  const recoverGame = useCallback(async (): Promise<GameState | null> => {
    if (!wallet.publicKey) return null;
    try {
      const provider = getProvider();
      const program = getProgram(provider);

      // Fetch all GameState accounts owned by this program for this player
      const accounts = await connection.getProgramAccounts(PROGRAM_ID, {
        filters: [
          { dataSize: 8 + 32 + 8 + 8 + 1 + 1 + 1 + 1 + 1 + 12 + 1 + 12 + 1 + 52 + 32 }, // GameState size (incl vrf_seed)
          { memcmp: { offset: 8, bytes: wallet.publicKey.toBase58() } }, // player field
        ],
      });

      for (const { pubkey } of accounts) {
        try {
          const state = await program.account.gameState.fetch(pubkey);
          const gs = state as unknown as GameState;
          // Only recover unsettled games
          if (!gs.settled) {
            setGameState(gs);
            setGamePda(pubkey);
            setCurrentGameId(gs.gameId);
            return gs;
          }
        } catch {
          // Skip accounts that fail to deserialize
        }
      }
    } catch {
      // Recovery is best-effort
    }
    return null;
  }, [connection, wallet, getProvider]);

  /** Reset all game state (used on wallet disconnect) */
  const resetState = useCallback(() => {
    setGameState(null);
    setGamePda(null);
    setCurrentGameId(null);
    setError(null);
    setIsLoading(false);
  }, []);

  const createGame = useCallback(
    async (betLamports: number, session?: SessionInfo): Promise<string> => {
      setIsLoading(true);
      setError(null);
      try {
        const provider = getProvider();
        const program = getProgram(provider);
        const playerKey = provider.wallet.publicKey;

        const gameId = new BN(Date.now());
        const gameIdBytes = gameId.toArrayLike(Buffer, "le", 8);

        const [game] = deriveGamePda(playerKey, gameIdBytes);
        const [houseConfig] = deriveHouseConfigPda();
        const [houseVault] = deriveHouseVaultPda();
        const [playerEscrow] = derivePlayerEscrowPda(playerKey);

        setCurrentGameId(gameId);
        setGamePda(game);

        if (session) {
          // Session-based: sign with ephemeral key, no wallet popup
          const ix = await program.methods
            .createGame(gameId, new BN(betLamports))
            .accounts({
              signer: session.keypair.publicKey,
              player: playerKey,
              game,
              playerEscrow,
              houseVault,
              houseConfig,
              session: session.pda,
              systemProgram: SystemProgram.programId,
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            } as any)
            .instruction();

          const tx = new Transaction().add(ix);
          tx.feePayer = session.keypair.publicKey;
          tx.recentBlockhash = (await connection.getLatestBlockhash()).blockhash;
          tx.sign(session.keypair);

          const sig = await connection.sendRawTransaction(tx.serialize());
          await connection.confirmTransaction(sig, "confirmed");

          await refreshGameState(game);
          return sig;
        } else {
          // Direct wallet signing (backward compat)
          const tx = await program.methods
            .createGame(gameId, new BN(betLamports))
            .accounts({
              signer: playerKey,
              player: playerKey,
              game,
              playerEscrow,
              houseVault,
              houseConfig,
              session: null,
              systemProgram: SystemProgram.programId,
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            } as any)
            .rpc();

          await refreshGameState(game);
          return tx;
        }
      } catch (e: unknown) {
        const msg = friendlyError(e);
        setError(msg);
        throw new Error(msg);
      } finally {
        setIsLoading(false);
      }
    },
    [connection, getProvider, refreshGameState]
  );

  const hit = useCallback(async (session?: SessionInfo): Promise<string> => {
    setIsLoading(true);
    setError(null);
    try {
      const provider = getProvider();
      const program = getProgram(provider);
      const playerKey = provider.wallet.publicKey;

      if (session) {
        const ix = await program.methods
          .hit()
          .accounts({
            signer: session.keypair.publicKey,
            player: playerKey,
            game: gamePda!,
            session: session.pda,
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          } as any)
          .instruction();

        const tx = new Transaction().add(ix);
        tx.feePayer = session.keypair.publicKey;
        tx.recentBlockhash = (await connection.getLatestBlockhash()).blockhash;
        tx.sign(session.keypair);

        const sig = await connection.sendRawTransaction(tx.serialize());
        await connection.confirmTransaction(sig, "confirmed");

        await refreshGameState(gamePda!);
        return sig;
      } else {
        const tx = await program.methods
          .hit()
          .accounts({
            signer: playerKey,
            player: playerKey,
            game: gamePda!,
            session: null,
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          } as any)
          .rpc();

        await refreshGameState(gamePda!);
        return tx;
      }
    } catch (e: unknown) {
      const msg = friendlyError(e);
      setError(msg);
      throw new Error(msg);
    } finally {
      setIsLoading(false);
    }
  }, [connection, getProvider, gamePda, refreshGameState]);

  const stand = useCallback(async (session?: SessionInfo): Promise<string> => {
    setIsLoading(true);
    setError(null);
    try {
      const provider = getProvider();
      const program = getProgram(provider);
      const playerKey = provider.wallet.publicKey;

      if (session) {
        const ix = await program.methods
          .stand()
          .accounts({
            signer: session.keypair.publicKey,
            player: playerKey,
            game: gamePda!,
            session: session.pda,
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          } as any)
          .instruction();

        const tx = new Transaction().add(ix);
        tx.feePayer = session.keypair.publicKey;
        tx.recentBlockhash = (await connection.getLatestBlockhash()).blockhash;
        tx.sign(session.keypair);

        const sig = await connection.sendRawTransaction(tx.serialize());
        await connection.confirmTransaction(sig, "confirmed");

        await refreshGameState(gamePda!);
        return sig;
      } else {
        const tx = await program.methods
          .stand()
          .accounts({
            signer: playerKey,
            player: playerKey,
            game: gamePda!,
            session: null,
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          } as any)
          .rpc();

        await refreshGameState(gamePda!);
        return tx;
      }
    } catch (e: unknown) {
      const msg = friendlyError(e);
      setError(msg);
      throw new Error(msg);
    } finally {
      setIsLoading(false);
    }
  }, [connection, getProvider, gamePda, refreshGameState]);

  const doubleDown = useCallback(async (session?: SessionInfo): Promise<string> => {
    setIsLoading(true);
    setError(null);
    try {
      const provider = getProvider();
      const program = getProgram(provider);
      const playerKey = provider.wallet.publicKey;

      const [houseVault] = deriveHouseVaultPda();
      const [playerEscrow] = derivePlayerEscrowPda(playerKey);

      if (session) {
        const ix = await program.methods
          .doubleDown()
          .accounts({
            signer: session.keypair.publicKey,
            player: playerKey,
            game: gamePda!,
            playerEscrow,
            houseVault,
            session: session.pda,
            systemProgram: SystemProgram.programId,
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          } as any)
          .instruction();

        const tx = new Transaction().add(ix);
        tx.feePayer = session.keypair.publicKey;
        tx.recentBlockhash = (await connection.getLatestBlockhash()).blockhash;
        tx.sign(session.keypair);

        const sig = await connection.sendRawTransaction(tx.serialize());
        await connection.confirmTransaction(sig, "confirmed");

        await refreshGameState(gamePda!);
        return sig;
      } else {
        const tx = await program.methods
          .doubleDown()
          .accounts({
            signer: playerKey,
            player: playerKey,
            game: gamePda!,
            playerEscrow,
            houseVault,
            session: null,
            systemProgram: SystemProgram.programId,
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          } as any)
          .rpc();

        await refreshGameState(gamePda!);
        return tx;
      }
    } catch (e: unknown) {
      const msg = friendlyError(e);
      setError(msg);
      throw new Error(msg);
    } finally {
      setIsLoading(false);
    }
  }, [connection, getProvider, gamePda, refreshGameState]);

  const settle = useCallback(async (): Promise<string> => {
    setIsLoading(true);
    setError(null);
    try {
      const provider = getProvider();
      const program = getProgram(provider);
      const playerKey = provider.wallet.publicKey;

      const [houseConfig] = deriveHouseConfigPda();
      const [houseVault] = deriveHouseVaultPda();
      const [playerEscrow] = derivePlayerEscrowPda(playerKey);

      const tx = await program.methods
        .settle()
        .accounts({
          player: playerKey,
          game: gamePda!,
          houseConfig,
          houseVault,
          playerEscrow,
          systemProgram: SystemProgram.programId,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        } as any)
        .rpc();

      await refreshGameState(gamePda!);
      return tx;
    } catch (e: unknown) {
      const msg = friendlyError(e);
      setError(msg);
      throw new Error(msg);
    } finally {
      setIsLoading(false);
    }
  }, [getProvider, gamePda, refreshGameState]);

  const closeGame = useCallback(async (session?: SessionInfo): Promise<string> => {
    setIsLoading(true);
    setError(null);
    try {
      const provider = getProvider();
      const program = getProgram(provider);
      const playerKey = provider.wallet.publicKey;

      if (session) {
        const ix = await program.methods
          .closeGame()
          .accounts({
            signer: session.keypair.publicKey,
            player: playerKey,
            game: gamePda!,
            session: session.pda,
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          } as any)
          .instruction();

        const tx = new Transaction().add(ix);
        tx.feePayer = session.keypair.publicKey;
        tx.recentBlockhash = (await connection.getLatestBlockhash()).blockhash;
        tx.sign(session.keypair);

        const sig = await connection.sendRawTransaction(tx.serialize());
        await connection.confirmTransaction(sig, "confirmed");

        setGameState(null);
        setGamePda(null);
        setCurrentGameId(null);
        return sig;
      } else {
        const tx = await program.methods
          .closeGame()
          .accounts({
            signer: playerKey,
            player: playerKey,
            game: gamePda!,
            session: null,
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          } as any)
          .rpc();

        setGameState(null);
        setGamePda(null);
        setCurrentGameId(null);
        return tx;
      }
    } catch (e: unknown) {
      const msg = friendlyError(e);
      setError(msg);
      throw new Error(msg);
    } finally {
      setIsLoading(false);
    }
  }, [connection, getProvider, gamePda]);

  const replay = useCallback(async (session?: SessionInfo): Promise<string> => {
    setIsLoading(true);
    setError(null);
    try {
      const provider = getProvider();
      const program = getProgram(provider);
      const playerKey = provider.wallet.publicKey;

      if (!gameState || !gamePda) throw new Error("No game to replay");

      const sameBet = gameState.bet;
      const [houseConfig] = deriveHouseConfigPda();
      const [houseVault] = deriveHouseVaultPda();
      const [playerEscrow] = derivePlayerEscrowPda(playerKey);

      // Build settle instruction
      const settleIx = await program.methods
        .settle()
        .accounts({
          player: playerKey,
          game: gamePda,
          houseConfig,
          houseVault,
          playerEscrow,
          systemProgram: SystemProgram.programId,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        } as any)
        .instruction();

      // Build close instruction
      const closeAccounts = session
        ? { signer: session.keypair.publicKey, player: playerKey, game: gamePda, session: session.pda }
        : { signer: playerKey, player: playerKey, game: gamePda, session: null };
      const closeIx = await program.methods
        .closeGame()
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        .accounts(closeAccounts as any)
        .instruction();

      // Build createGame instruction with new game ID but same bet
      const newGameId = new BN(Date.now());
      const newGameIdBytes = newGameId.toArrayLike(Buffer, "le", 8);
      const [newGame] = deriveGamePda(playerKey, newGameIdBytes);

      const createAccounts = session
        ? {
            signer: session.keypair.publicKey, player: playerKey, game: newGame,
            playerEscrow, houseVault, houseConfig, session: session.pda,
            systemProgram: SystemProgram.programId,
          }
        : {
            signer: playerKey, player: playerKey, game: newGame,
            playerEscrow, houseVault, houseConfig, session: null,
            systemProgram: SystemProgram.programId,
          };
      const createIx = await program.methods
        .createGame(newGameId, sameBet)
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        .accounts(createAccounts as any)
        .instruction();

      // Bundle all 3 into a single transaction
      const tx = new Transaction().add(settleIx).add(closeIx).add(createIx);

      let sig: string;
      if (session) {
        tx.feePayer = session.keypair.publicKey;
        tx.recentBlockhash = (await connection.getLatestBlockhash()).blockhash;
        tx.sign(session.keypair);
        sig = await connection.sendRawTransaction(tx.serialize());
        await connection.confirmTransaction(sig, "confirmed");
      } else {
        tx.feePayer = playerKey;
        tx.recentBlockhash = (await connection.getLatestBlockhash()).blockhash;
        if (!wallet.signTransaction) throw new Error("Wallet not connected");
        const signed = await wallet.signTransaction(tx);
        sig = await connection.sendRawTransaction(signed.serialize());
        await connection.confirmTransaction(sig, "confirmed");
      }

      // Update state to new game
      setCurrentGameId(newGameId);
      setGamePda(newGame);
      await refreshGameState(newGame);
      return sig;
    } catch (e: unknown) {
      const msg = friendlyError(e);
      setError(msg);
      throw new Error(msg);
    } finally {
      setIsLoading(false);
    }
  }, [connection, wallet, getProvider, gameState, gamePda, refreshGameState]);

  /** Build a createGame instruction without submitting. For tx bundling. */
  const buildCreateGameIx = useCallback(
    async (betLamports: number, signerPubkey: PublicKey, sessionPdaKey: PublicKey) => {
      const provider = getProvider();
      const program = getProgram(provider);
      const playerKey = provider.wallet.publicKey;

      const gameId = new BN(Date.now());
      const gameIdBytes = gameId.toArrayLike(Buffer, "le", 8);

      const [game] = deriveGamePda(playerKey, gameIdBytes);
      const [houseConfig] = deriveHouseConfigPda();
      const [houseVault] = deriveHouseVaultPda();
      const [playerEscrow] = derivePlayerEscrowPda(playerKey);

      const ix = await program.methods
        .createGame(gameId, new BN(betLamports))
        .accounts({
          signer: signerPubkey,
          player: playerKey,
          game,
          playerEscrow,
          houseVault,
          houseConfig,
          session: sessionPdaKey,
          systemProgram: SystemProgram.programId,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        } as any)
        .instruction();

      return { ix, gameId, gamePda: game };
    },
    [getProvider]
  );

  /** Commit game state after a bundled tx confirms. */
  const finalizeCreateGame = useCallback(
    async (gameId: BN, game: PublicKey) => {
      setCurrentGameId(gameId);
      setGamePda(game);
      await refreshGameState(game);
    },
    [refreshGameState]
  );

  const statusKey = gameState
    ? (Object.keys(gameState.status)[0] as string)
    : null;

  const isResolved =
    statusKey === "playerWon" ||
    statusKey === "playerBlackjack" ||
    statusKey === "dealerWon" ||
    statusKey === "push";

  return {
    createGame,
    buildCreateGameIx,
    finalizeCreateGame,
    hit,
    stand,
    doubleDown,
    settle,
    closeGame,
    replay,
    recoverGame,
    resetState,
    gameState,
    gamePda,
    currentGameId,
    isLoading,
    error,
    statusKey,
    isResolved,
  };
}
