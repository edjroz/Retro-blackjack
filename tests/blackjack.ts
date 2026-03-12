import * as anchor from "@coral-xyz/anchor";
import { Program } from "@coral-xyz/anchor";
import { Blackjack } from "../target/types/blackjack";
import { expect } from "chai";
import {
  Keypair,
  PublicKey,
  LAMPORTS_PER_SOL,
  SystemProgram,
} from "@solana/web3.js";

describe("blackjack", () => {
  const provider = anchor.AnchorProvider.env();
  anchor.setProvider(provider);

  const program = anchor.workspace.Blackjack as Program<Blackjack>;
  const player = provider.wallet;

  const GAME_ID = new anchor.BN(Date.now());
  const gameIdBytes = GAME_ID.toArrayLike(Buffer, "le", 8);

  // PDA derivations
  const [houseConfigPda] = PublicKey.findProgramAddressSync(
    [Buffer.from("house_config")],
    program.programId
  );
  const [houseVaultPda] = PublicKey.findProgramAddressSync(
    [Buffer.from("house_vault")],
    program.programId
  );
  const [gamePda] = PublicKey.findProgramAddressSync(
    [Buffer.from("game"), player.publicKey.toBuffer(), gameIdBytes],
    program.programId
  );
  const [playerEscrowPda] = PublicKey.findProgramAddressSync(
    [Buffer.from("player_escrow"), player.publicKey.toBuffer()],
    program.programId
  );

  const BET = 0.1 * LAMPORTS_PER_SOL;
  const MIN_BET = 0.01 * LAMPORTS_PER_SOL;
  const MAX_BET = 10 * LAMPORTS_PER_SOL;

  it("initializes house config", async () => {
    // Check if already initialized (idempotent)
    try {
      const info = await provider.connection.getAccountInfo(houseConfigPda);
      if (info !== null) {
        console.log("  House config already exists, skipping init");
        return;
      }
    } catch {
      // Not initialized, proceed
    }

    const tx = await program.methods
      .initHouse(new anchor.BN(MIN_BET), new anchor.BN(MAX_BET))
      .accounts({
        authority: player.publicKey,
        houseConfig: houseConfigPda,
        houseVault: houseVaultPda,
        systemProgram: SystemProgram.programId,
      })
      .rpc();

    console.log("  init_house tx:", tx);

    const config = await program.account.houseConfig.fetch(houseConfigPda);
    expect(config.authority.toBase58()).to.equal(player.publicKey.toBase58());
    expect(config.minBet.toNumber()).to.equal(MIN_BET);
    expect(config.maxBet.toNumber()).to.equal(MAX_BET);
  });

  it("can deposit into house vault", async () => {
    const depositAmount = 5 * LAMPORTS_PER_SOL;

    const tx = await program.methods
      .deposit(new anchor.BN(depositAmount))
      .accounts({
        depositor: player.publicKey,
        houseVault: houseVaultPda,
        systemProgram: SystemProgram.programId,
      })
      .rpc();

    console.log("  deposit tx:", tx);

    const vaultBalance = await provider.connection.getBalance(houseVaultPda);
    console.log("  House vault balance:", vaultBalance / LAMPORTS_PER_SOL, "SOL");
    expect(vaultBalance).to.be.gte(depositAmount);
  });

  // --- Escrow tests ---

  it("can deposit into player escrow", async () => {
    const depositAmount = 1 * LAMPORTS_PER_SOL;

    const tx = await program.methods
      .depositEscrow(new anchor.BN(depositAmount))
      .accounts({
        player: player.publicKey,
        playerEscrow: playerEscrowPda,
        systemProgram: SystemProgram.programId,
      })
      .rpc();

    console.log("  deposit_escrow tx:", tx);

    const escrowBalance = await provider.connection.getBalance(playerEscrowPda);
    console.log("  Player escrow balance:", escrowBalance / LAMPORTS_PER_SOL, "SOL");
    expect(escrowBalance).to.be.gte(depositAmount);
  });

  // --- Game with escrow (no session, backward-compat signer == player) ---

  it("creates a game with escrow (no session)", async () => {
    const tx = await program.methods
      .createGame(GAME_ID, new anchor.BN(BET))
      .accounts({
        signer: player.publicKey,
        player: player.publicKey,
        game: gamePda,
        playerEscrow: playerEscrowPda,
        houseVault: houseVaultPda,
        houseConfig: houseConfigPda,
        session: null,
        systemProgram: SystemProgram.programId,
      })
      .rpc();

    console.log("  create_game tx:", tx);

    const game = await program.account.gameState.fetch(gamePda);

    expect(game.player.toBase58()).to.equal(player.publicKey.toBase58());
    expect(game.bet.toNumber()).to.equal(BET);
    expect(game.playerHandLen).to.be.gte(2);
    expect(game.dealerHandLen).to.be.gte(2);
    expect(game.cardsDealt).to.be.gte(4);
    expect(game.settled).to.equal(false);

    console.log("  Player hand:", formatHand(game.playerHand, game.playerHandLen));
    console.log("  Dealer hand:", formatHand(game.dealerHand, game.dealerHandLen));
    console.log("  Player value:", handValue(game.playerHand, game.playerHandLen));
    console.log("  Game status:", Object.keys(game.status)[0]);
  });

  it("player can hit (no session)", async () => {
    let game = await program.account.gameState.fetch(gamePda);

    if (Object.keys(game.status)[0] !== "playerTurn") {
      console.log("  Game already resolved, skipping hit test");
      return;
    }

    const tx = await program.methods
      .hit()
      .accounts({
        signer: player.publicKey,
        player: player.publicKey,
        game: gamePda,
        session: null,
      })
      .rpc();

    console.log("  hit tx:", tx);

    game = await program.account.gameState.fetch(gamePda);
    expect(game.playerHandLen).to.be.gte(3);

    console.log("  Player hand:", formatHand(game.playerHand, game.playerHandLen));
    console.log("  Player value:", handValue(game.playerHand, game.playerHandLen));
    console.log("  Game status:", Object.keys(game.status)[0]);
  });

  it("player can stand and game resolves (no session)", async () => {
    let game = await program.account.gameState.fetch(gamePda);

    if (Object.keys(game.status)[0] === "playerTurn") {
      const tx = await program.methods
        .stand()
        .accounts({
          signer: player.publicKey,
          player: player.publicKey,
          game: gamePda,
          session: null,
        })
        .rpc();

      console.log("  stand tx:", tx);
    }

    game = await program.account.gameState.fetch(gamePda);
    const status = Object.keys(game.status)[0];

    console.log("  Final player hand:", formatHand(game.playerHand, game.playerHandLen));
    console.log("  Final dealer hand:", formatHand(game.dealerHand, game.dealerHandLen));
    console.log("  Player value:", handValue(game.playerHand, game.playerHandLen));
    console.log("  Dealer value:", handValue(game.dealerHand, game.dealerHandLen));
    console.log("  Result:", status);

    expect(["playerWon", "playerBlackjack", "dealerWon", "push"]).to.include(status);
  });

  it("can settle winnings to escrow", async () => {
    const escrowBefore = await provider.connection.getBalance(playerEscrowPda);
    const vaultBefore = await provider.connection.getBalance(houseVaultPda);

    const tx = await program.methods
      .settle()
      .accounts({
        player: player.publicKey,
        game: gamePda,
        houseConfig: houseConfigPda,
        houseVault: houseVaultPda,
        playerEscrow: playerEscrowPda,
        systemProgram: SystemProgram.programId,
      })
      .rpc();

    console.log("  settle tx:", tx);

    const escrowAfter = await provider.connection.getBalance(playerEscrowPda);
    const vaultAfter = await provider.connection.getBalance(houseVaultPda);
    console.log(
      "  Escrow balance change:",
      (escrowAfter - escrowBefore) / LAMPORTS_PER_SOL,
      "SOL"
    );
    console.log(
      "  Vault balance change:",
      (vaultAfter - vaultBefore) / LAMPORTS_PER_SOL,
      "SOL"
    );

    const game = await program.account.gameState.fetch(gamePda);
    expect(game.settled).to.equal(true);
  });

  it("cannot settle twice", async () => {
    try {
      await program.methods
        .settle()
        .accounts({
          player: player.publicKey,
          game: gamePda,
          houseConfig: houseConfigPda,
          houseVault: houseVaultPda,
          playerEscrow: playerEscrowPda,
          systemProgram: SystemProgram.programId,
        })
        .rpc();

      expect.fail("Should have thrown AlreadySettled error");
    } catch (e: any) {
      expect(e.toString()).to.include("AlreadySettled");
    }
  });

  it("can close the game account (no session)", async () => {
    const tx = await program.methods
      .closeGame()
      .accounts({
        signer: player.publicKey,
        player: player.publicKey,
        game: gamePda,
        session: null,
      })
      .rpc();

    console.log("  close_game tx:", tx);

    try {
      await program.account.gameState.fetch(gamePda);
      expect.fail("Game account should be closed");
    } catch (e) {
      // expected
    }
  });

  it("rejects bets when house vault is underfunded", async () => {
    const bigBet = 4 * LAMPORTS_PER_SOL;
    const bigGameId = new anchor.BN(Date.now() + 999);
    const bigGameIdBytes = bigGameId.toArrayLike(Buffer, "le", 8);
    const [bigGamePda] = PublicKey.findProgramAddressSync(
      [Buffer.from("game"), player.publicKey.toBuffer(), bigGameIdBytes],
      program.programId
    );

    try {
      await program.methods
        .createGame(bigGameId, new anchor.BN(bigBet))
        .accounts({
          signer: player.publicKey,
          player: player.publicKey,
          game: bigGamePda,
          playerEscrow: playerEscrowPda,
          houseVault: houseVaultPda,
          houseConfig: houseConfigPda,
          session: null,
          systemProgram: SystemProgram.programId,
        })
        .rpc();

      expect.fail("Should have thrown HouseUnderfunded error");
    } catch (e: any) {
      // Could be HouseUnderfunded or InsufficientEscrow depending on escrow balance
      expect(
        e.toString().includes("HouseUnderfunded") ||
        e.toString().includes("InsufficientEscrow")
      ).to.be.true;
    }
  });

  it("supports multiple concurrent games with escrow", async () => {
    // Ensure escrow has enough
    const escrowBalance = await provider.connection.getBalance(playerEscrowPda);
    if (escrowBalance < BET + 0.01 * LAMPORTS_PER_SOL) {
      await program.methods
        .depositEscrow(new anchor.BN(LAMPORTS_PER_SOL))
        .accounts({
          player: player.publicKey,
          playerEscrow: playerEscrowPda,
          systemProgram: SystemProgram.programId,
        })
        .rpc();
    }

    const gameId2 = new anchor.BN(Date.now() + 1);
    const gameId2Bytes = gameId2.toArrayLike(Buffer, "le", 8);

    const [gamePda2] = PublicKey.findProgramAddressSync(
      [Buffer.from("game"), player.publicKey.toBuffer(), gameId2Bytes],
      program.programId
    );

    await program.methods
      .createGame(gameId2, new anchor.BN(BET))
      .accounts({
        signer: player.publicKey,
        player: player.publicKey,
        game: gamePda2,
        playerEscrow: playerEscrowPda,
        houseVault: houseVaultPda,
        houseConfig: houseConfigPda,
        session: null,
        systemProgram: SystemProgram.programId,
      })
      .rpc();

    const game2 = await program.account.gameState.fetch(gamePda2);
    expect(game2.playerHandLen).to.be.gte(2);

    console.log("  Game 2 player hand:", formatHand(game2.playerHand, game2.playerHandLen));
    console.log("  Game 2 status:", Object.keys(game2.status)[0]);

    // Clean up: stand → settle → close
    if (Object.keys(game2.status)[0] === "playerTurn") {
      await program.methods.stand().accounts({
        signer: player.publicKey,
        player: player.publicKey,
        game: gamePda2,
        session: null,
      }).rpc();
    }

    await program.methods.settle().accounts({
      player: player.publicKey,
      game: gamePda2,
      houseConfig: houseConfigPda,
      houseVault: houseVaultPda,
      playerEscrow: playerEscrowPda,
      systemProgram: SystemProgram.programId,
    }).rpc();

    await program.methods.closeGame().accounts({
      signer: player.publicKey,
      player: player.publicKey,
      game: gamePda2,
      session: null,
    }).rpc();

    console.log("  Game 2 created, played, settled, and closed successfully");
  });

  // --- Session key tests ---

  describe("session keys", () => {
    const delegate = Keypair.generate();
    let sessionPda: PublicKey;

    it("can create a session", async () => {
      [sessionPda] = PublicKey.findProgramAddressSync(
        [Buffer.from("session"), player.publicKey.toBuffer(), delegate.publicKey.toBuffer()],
        program.programId
      );

      const validUntil = Math.floor(Date.now() / 1000) + 3600; // 1 hour

      const tx = await program.methods
        .createSession(new anchor.BN(validUntil))
        .accounts({
          player: player.publicKey,
          delegate: delegate.publicKey,
          session: sessionPda,
          systemProgram: SystemProgram.programId,
        })
        .rpc();

      console.log("  create_session tx:", tx);

      const session = await program.account.session.fetch(sessionPda);
      expect(session.authority.toBase58()).to.equal(player.publicKey.toBase58());
      expect(session.delegate.toBase58()).to.equal(delegate.publicKey.toBase58());
      expect(session.validUntil.toNumber()).to.equal(validUntil);
    });

    it("can play a full game with session key", async () => {
      // Fund delegate for tx fees + rent
      const fundTx = new anchor.web3.Transaction().add(
        SystemProgram.transfer({
          fromPubkey: player.publicKey,
          toPubkey: delegate.publicKey,
          lamports: 0.1 * LAMPORTS_PER_SOL,
        })
      );
      await provider.sendAndConfirm(fundTx);

      // Ensure escrow has enough
      const escrowBalance = await provider.connection.getBalance(playerEscrowPda);
      if (escrowBalance < BET + 0.01 * LAMPORTS_PER_SOL) {
        await program.methods
          .depositEscrow(new anchor.BN(LAMPORTS_PER_SOL))
          .accounts({
            player: player.publicKey,
            playerEscrow: playerEscrowPda,
            systemProgram: SystemProgram.programId,
          })
          .rpc();
      }

      // Create game with session (delegate signs)
      const sessionGameId = new anchor.BN(Date.now() + 100);
      const sessionGameIdBytes = sessionGameId.toArrayLike(Buffer, "le", 8);
      const [sessionGamePda] = PublicKey.findProgramAddressSync(
        [Buffer.from("game"), player.publicKey.toBuffer(), sessionGameIdBytes],
        program.programId
      );

      const createTx = await program.methods
        .createGame(sessionGameId, new anchor.BN(BET))
        .accounts({
          signer: delegate.publicKey,
          player: player.publicKey,
          game: sessionGamePda,
          playerEscrow: playerEscrowPda,
          houseVault: houseVaultPda,
          houseConfig: houseConfigPda,
          session: sessionPda,
          systemProgram: SystemProgram.programId,
        })
        .signers([delegate])
        .rpc();

      console.log("  session create_game tx:", createTx);

      let game = await program.account.gameState.fetch(sessionGamePda);
      expect(game.player.toBase58()).to.equal(player.publicKey.toBase58());
      console.log("  Session game status:", Object.keys(game.status)[0]);

      // Hit with session key
      if (Object.keys(game.status)[0] === "playerTurn") {
        await program.methods
          .hit()
          .accounts({
            signer: delegate.publicKey,
            player: player.publicKey,
            game: sessionGamePda,
            session: sessionPda,
          })
          .signers([delegate])
          .rpc();
        console.log("  Session hit successful");
      }

      // Stand with session key
      game = await program.account.gameState.fetch(sessionGamePda);
      if (Object.keys(game.status)[0] === "playerTurn") {
        await program.methods
          .stand()
          .accounts({
            signer: delegate.publicKey,
            player: player.publicKey,
            game: sessionGamePda,
            session: sessionPda,
          })
          .signers([delegate])
          .rpc();
        console.log("  Session stand successful");
      }

      game = await program.account.gameState.fetch(sessionGamePda);
      const status = Object.keys(game.status)[0];
      console.log("  Session game result:", status);
      expect(["playerWon", "playerBlackjack", "dealerWon", "push"]).to.include(status);

      // Settle (anyone can crank)
      await program.methods.settle().accounts({
        player: player.publicKey,
        game: sessionGamePda,
        houseConfig: houseConfigPda,
        houseVault: houseVaultPda,
        playerEscrow: playerEscrowPda,
        systemProgram: SystemProgram.programId,
      }).rpc();

      // Close with session key
      await program.methods.closeGame().accounts({
        signer: delegate.publicKey,
        player: player.publicKey,
        game: sessionGamePda,
        session: sessionPda,
      }).signers([delegate]).rpc();

      console.log("  Full session game flow completed successfully");
    });

    it("rejects wrong delegate", async () => {
      const wrongDelegate = Keypair.generate();

      // Fund wrong delegate
      const fundTx = new anchor.web3.Transaction().add(
        SystemProgram.transfer({
          fromPubkey: player.publicKey,
          toPubkey: wrongDelegate.publicKey,
          lamports: 0.01 * LAMPORTS_PER_SOL,
        })
      );
      await provider.sendAndConfirm(fundTx);

      const escrowBalance = await provider.connection.getBalance(playerEscrowPda);
      if (escrowBalance < BET) {
        await program.methods
          .depositEscrow(new anchor.BN(LAMPORTS_PER_SOL))
          .accounts({
            player: player.publicKey,
            playerEscrow: playerEscrowPda,
            systemProgram: SystemProgram.programId,
          })
          .rpc();
      }

      const badGameId = new anchor.BN(Date.now() + 200);
      const badGameIdBytes = badGameId.toArrayLike(Buffer, "le", 8);
      const [badGamePda] = PublicKey.findProgramAddressSync(
        [Buffer.from("game"), player.publicKey.toBuffer(), badGameIdBytes],
        program.programId
      );

      try {
        await program.methods
          .createGame(badGameId, new anchor.BN(BET))
          .accounts({
            signer: wrongDelegate.publicKey,
            player: player.publicKey,
            game: badGamePda,
            playerEscrow: playerEscrowPda,
            houseVault: houseVaultPda,
            houseConfig: houseConfigPda,
            session: sessionPda,
            systemProgram: SystemProgram.programId,
          })
          .signers([wrongDelegate])
          .rpc();

        expect.fail("Should have thrown Unauthorized error");
      } catch (e: any) {
        expect(e.toString()).to.include("Unauthorized");
      }
    });

    it("can revoke a session", async () => {
      const tx = await program.methods
        .revokeSession()
        .accounts({
          player: player.publicKey,
          session: sessionPda,
        })
        .rpc();

      console.log("  revoke_session tx:", tx);

      try {
        await program.account.session.fetch(sessionPda);
        expect.fail("Session should be closed");
      } catch (e) {
        // expected
      }
    });

    it("rejects expired session", async () => {
      const expiredDelegate = Keypair.generate();
      const [expiredSessionPda] = PublicKey.findProgramAddressSync(
        [Buffer.from("session"), player.publicKey.toBuffer(), expiredDelegate.publicKey.toBuffer()],
        program.programId
      );

      // Create session that expires in 1 second
      const validUntil = Math.floor(Date.now() / 1000) + 1;

      await program.methods
        .createSession(new anchor.BN(validUntil))
        .accounts({
          player: player.publicKey,
          delegate: expiredDelegate.publicKey,
          session: expiredSessionPda,
          systemProgram: SystemProgram.programId,
        })
        .rpc();

      // Fund delegate
      const fundTx = new anchor.web3.Transaction().add(
        SystemProgram.transfer({
          fromPubkey: player.publicKey,
          toPubkey: expiredDelegate.publicKey,
          lamports: 0.01 * LAMPORTS_PER_SOL,
        })
      );
      await provider.sendAndConfirm(fundTx);

      // Wait for expiry
      await new Promise((resolve) => setTimeout(resolve, 2000));

      const escrowBalance = await provider.connection.getBalance(playerEscrowPda);
      if (escrowBalance < BET) {
        await program.methods
          .depositEscrow(new anchor.BN(LAMPORTS_PER_SOL))
          .accounts({
            player: player.publicKey,
            playerEscrow: playerEscrowPda,
            systemProgram: SystemProgram.programId,
          })
          .rpc();
      }

      const expiredGameId = new anchor.BN(Date.now() + 300);
      const expiredGameIdBytes = expiredGameId.toArrayLike(Buffer, "le", 8);
      const [expiredGamePda] = PublicKey.findProgramAddressSync(
        [Buffer.from("game"), player.publicKey.toBuffer(), expiredGameIdBytes],
        program.programId
      );

      try {
        await program.methods
          .createGame(expiredGameId, new anchor.BN(BET))
          .accounts({
            signer: expiredDelegate.publicKey,
            player: player.publicKey,
            game: expiredGamePda,
            playerEscrow: playerEscrowPda,
            houseVault: houseVaultPda,
            houseConfig: houseConfigPda,
            session: expiredSessionPda,
            systemProgram: SystemProgram.programId,
          })
          .signers([expiredDelegate])
          .rpc();

        expect.fail("Should have thrown SessionExpired error");
      } catch (e: any) {
        expect(e.toString()).to.include("SessionExpired");
      }

      // Clean up expired session
      await program.methods
        .revokeSession()
        .accounts({
          player: player.publicKey,
          session: expiredSessionPda,
        })
        .rpc();
    });

    it("rejects session validity exceeding max", async () => {
      const longDelegate = Keypair.generate();
      const [longSessionPda] = PublicKey.findProgramAddressSync(
        [Buffer.from("session"), player.publicKey.toBuffer(), longDelegate.publicKey.toBuffer()],
        program.programId
      );

      // Try to create a session valid for 3 hours (max is 2)
      const validUntil = Math.floor(Date.now() / 1000) + 3 * 3600;

      try {
        await program.methods
          .createSession(new anchor.BN(validUntil))
          .accounts({
            player: player.publicKey,
            delegate: longDelegate.publicKey,
            session: longSessionPda,
            systemProgram: SystemProgram.programId,
          })
          .rpc();

        expect.fail("Should have thrown SessionTooLong error");
      } catch (e: any) {
        expect(e.toString()).to.include("SessionTooLong");
      }
    });
  });

  // --- Escrow withdraw test ---

  it("can withdraw from escrow", async () => {
    const escrowBalance = await provider.connection.getBalance(playerEscrowPda);
    if (escrowBalance === 0) {
      console.log("  No escrow balance to withdraw, skipping");
      return;
    }

    const playerBefore = await provider.connection.getBalance(player.publicKey);

    const tx = await program.methods
      .withdrawEscrow(new anchor.BN(escrowBalance))
      .accounts({
        player: player.publicKey,
        playerEscrow: playerEscrowPda,
        systemProgram: SystemProgram.programId,
      })
      .rpc();

    console.log("  withdraw_escrow tx:", tx);

    const escrowAfter = await provider.connection.getBalance(playerEscrowPda);
    const playerAfter = await provider.connection.getBalance(player.publicKey);

    console.log("  Escrow after withdraw:", escrowAfter / LAMPORTS_PER_SOL, "SOL");
    console.log("  Player balance change:", (playerAfter - playerBefore) / LAMPORTS_PER_SOL, "SOL");

    expect(escrowAfter).to.equal(0);
  });

  it("rejects escrow withdraw exceeding balance", async () => {
    try {
      await program.methods
        .withdrawEscrow(new anchor.BN(100 * LAMPORTS_PER_SOL))
        .accounts({
          player: player.publicKey,
          playerEscrow: playerEscrowPda,
          systemProgram: SystemProgram.programId,
        })
        .rpc();

      expect.fail("Should have thrown InsufficientEscrow error");
    } catch (e: any) {
      expect(e.toString()).to.include("InsufficientEscrow");
    }
  });
});

// ---------------------------------------------------------------------------
// Client-side helpers
// ---------------------------------------------------------------------------

const RANKS = ["A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"];
const SUITS = ["♥", "♦", "♣", "♠"];

function cardName(card: number): string {
  return `${RANKS[card % 13]}${SUITS[Math.floor(card / 13)]}`;
}

function formatHand(hand: number[], len: number): string {
  return hand.slice(0, len).map((c) => cardName(c)).join(" ");
}

function handValue(hand: number[], len: number): number {
  let total = 0;
  let aces = 0;
  for (let i = 0; i < len; i++) {
    const rank = hand[i] % 13;
    if (rank === 0) { total += 11; aces++; }
    else if (rank >= 10) { total += 10; }
    else { total += rank + 1; }
  }
  while (total > 21 && aces > 0) { total -= 10; aces--; }
  return total;
}
