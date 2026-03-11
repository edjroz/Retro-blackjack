import * as anchor from "@coral-xyz/anchor";
import { Program } from "@coral-xyz/anchor";
import { Blackjack } from "../target/types/blackjack";
import { expect } from "chai";
import {
  PublicKey,
  Keypair,
  LAMPORTS_PER_SOL,
  SystemProgram,
} from "@solana/web3.js";

describe("blackjack", () => {
  const provider = anchor.AnchorProvider.env();
  anchor.setProvider(provider);

  const program = anchor.workspace.Blackjack as Program<Blackjack>;
  const player = provider.wallet;

  // PDA derivations
  const [gamePda] = PublicKey.findProgramAddressSync(
    [Buffer.from("game"), player.publicKey.toBuffer()],
    program.programId
  );
  const [vaultPda] = PublicKey.findProgramAddressSync(
    [Buffer.from("vault"), player.publicKey.toBuffer()],
    program.programId
  );

  const BET = 0.1 * LAMPORTS_PER_SOL; // 0.1 SOL

  it("creates a game and deals initial cards", async () => {
    const tx = await program.methods
      .createGame(new anchor.BN(BET))
      .accounts({
        player: player.publicKey,
        game: gamePda,
        gameVault: vaultPda,
        systemProgram: SystemProgram.programId,
      })
      .rpc();

    console.log("  create_game tx:", tx);

    const game = await program.account.gameState.fetch(gamePda);

    expect(game.player.toBase58()).to.equal(player.publicKey.toBase58());
    expect(game.bet.toNumber()).to.equal(BET);
    expect(game.playerHandLen).to.equal(2);
    expect(game.dealerHandLen).to.equal(2);
    expect(game.cardsDeal).to.equal(4);

    // Print the hands for fun
    console.log("  Player hand:", formatHand(game.playerHand, game.playerHandLen));
    console.log("  Dealer hand:", formatHand(game.dealerHand, game.dealerHandLen));
    console.log("  Player value:", handValue(game.playerHand, game.playerHandLen));
    console.log("  Game status:", Object.keys(game.status)[0]);
  });

  it("player can hit", async () => {
    let game = await program.account.gameState.fetch(gamePda);

    // Only hit if the game is still in PlayerTurn
    if (Object.keys(game.status)[0] !== "playerTurn") {
      console.log("  Game already resolved (natural blackjack?), skipping hit test");
      return;
    }

    const tx = await program.methods
      .hit()
      .accounts({
        player: player.publicKey,
        game: gamePda,
      })
      .rpc();

    console.log("  hit tx:", tx);

    game = await program.account.gameState.fetch(gamePda);
    expect(game.playerHandLen).to.be.gte(3);

    console.log("  Player hand:", formatHand(game.playerHand, game.playerHandLen));
    console.log("  Player value:", handValue(game.playerHand, game.playerHandLen));
    console.log("  Game status:", Object.keys(game.status)[0]);
  });

  it("player can stand and game resolves", async () => {
    let game = await program.account.gameState.fetch(gamePda);

    if (Object.keys(game.status)[0] === "playerTurn") {
      const tx = await program.methods
        .stand()
        .accounts({
          player: player.publicKey,
          game: gamePda,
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

    expect(["playerWon", "playerBlackjack", "dealerWon", "push"]).to.include(
      status
    );
  });

  it("can settle winnings", async () => {
    const balanceBefore = await provider.connection.getBalance(
      player.publicKey
    );

    const tx = await program.methods
      .settle()
      .accounts({
        player: player.publicKey,
        game: gamePda,
        gameVault: vaultPda,
        systemProgram: SystemProgram.programId,
      })
      .rpc();

    console.log("  settle tx:", tx);

    const balanceAfter = await provider.connection.getBalance(
      player.publicKey
    );
    console.log(
      "  Balance change:",
      (balanceAfter - balanceBefore) / LAMPORTS_PER_SOL,
      "SOL"
    );
  });

  it("can close the game account", async () => {
    const tx = await program.methods
      .closeGame()
      .accounts({
        player: player.publicKey,
        game: gamePda,
      })
      .rpc();

    console.log("  close_game tx:", tx);

    // Account should no longer exist
    try {
      await program.account.gameState.fetch(gamePda);
      expect.fail("Game account should be closed");
    } catch (e) {
      // expected
    }
  });
});

// ---------------------------------------------------------------------------
// Client-side helpers (mirrors on-chain logic for display)
// ---------------------------------------------------------------------------

const RANKS = ["A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"];
const SUITS = ["♥", "♦", "♣", "♠"];

function cardName(card: number): string {
  return `${RANKS[card % 13]}${SUITS[Math.floor(card / 13)]}`;
}

function formatHand(hand: number[], len: number): string {
  return hand
    .slice(0, len)
    .map((c) => cardName(c))
    .join(" ");
}

function handValue(hand: number[], len: number): number {
  let total = 0;
  let aces = 0;
  for (let i = 0; i < len; i++) {
    const rank = hand[i] % 13;
    if (rank === 0) {
      total += 11;
      aces++;
    } else if (rank >= 10) {
      total += 10;
    } else {
      total += rank + 1;
    }
  }
  while (total > 21 && aces > 0) {
    total -= 10;
    aces--;
  }
  return total;
}
