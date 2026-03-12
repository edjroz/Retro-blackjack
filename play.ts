import * as anchor from "@coral-xyz/anchor";
import { Program } from "@coral-xyz/anchor";
import { Blackjack } from "./target/types/blackjack";
import {
  PublicKey,
  LAMPORTS_PER_SOL,
  SystemProgram,
} from "@solana/web3.js";
import * as readline from "readline";

// Card display helpers
const RANKS = ["A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"];
const SUITS = ["♥", "♦", "♣", "♠"];

function cardName(card: number): string {
  return `${RANKS[card % 13]}${SUITS[Math.floor(card / 13)]}`;
}

function formatHand(hand: number[], len: number): string {
  return hand.slice(0, len).map((c) => cardName(c)).join("  ");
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

function ask(rl: readline.Interface, question: string): Promise<string> {
  return new Promise((resolve) => rl.question(question, resolve));
}

function clearScreen() {
  process.stdout.write("\x1b[2J\x1b[H");
}

function printTable(game: any, showDealerHole: boolean) {
  const dealerHand = game.dealerHand as number[];
  const playerHand = game.playerHand as number[];
  const dealerLen = game.dealerHandLen as number;
  const playerLen = game.playerHandLen as number;

  console.log("\x1b[32m╔══════════════════════════════════════╗\x1b[0m");
  console.log("\x1b[32m║\x1b[0m  \x1b[33mSOLANA BLACKJACK\x1b[0m                   \x1b[32m║\x1b[0m");
  console.log("\x1b[32m╠══════════════════════════════════════╣\x1b[0m");
  console.log("\x1b[32m║\x1b[0m                                      \x1b[32m║\x1b[0m");

  if (showDealerHole) {
    const dv = handValue(dealerHand, dealerLen);
    console.log(`\x1b[32m║\x1b[0m  DEALER (${dv}):`);
    console.log(`\x1b[32m║\x1b[0m  ${formatHand(dealerHand, dealerLen)}`);
  } else {
    const upCard = cardName(dealerHand[0]);
    console.log(`\x1b[32m║\x1b[0m  DEALER (?):`);
    console.log(`\x1b[32m║\x1b[0m  ${upCard}  [??]`);
  }

  console.log("\x1b[32m║\x1b[0m                                      \x1b[32m║\x1b[0m");
  console.log("\x1b[32m║\x1b[0m  ──────────────────────────────────  \x1b[32m║\x1b[0m");
  console.log("\x1b[32m║\x1b[0m                                      \x1b[32m║\x1b[0m");

  const pv = handValue(playerHand, playerLen);
  console.log(`\x1b[32m║\x1b[0m  PLAYER (${pv}):`);
  console.log(`\x1b[32m║\x1b[0m  ${formatHand(playerHand, playerLen)}`);

  console.log("\x1b[32m║\x1b[0m                                      \x1b[32m║\x1b[0m");
  console.log(`\x1b[32m║\x1b[0m  Bet: ${game.bet.toNumber() / LAMPORTS_PER_SOL} SOL`);
  console.log("\x1b[32m╚══════════════════════════════════════╝\x1b[0m");
}

function deriveGamePda(playerKey: PublicKey, gameId: anchor.BN, programId: PublicKey) {
  const gameIdBytes = gameId.toArrayLike(Buffer, "le", 8);
  const [gamePda] = PublicKey.findProgramAddressSync(
    [Buffer.from("game"), playerKey.toBuffer(), gameIdBytes],
    programId
  );
  return gamePda;
}

function deriveHouseVaultPda(programId: PublicKey) {
  const [houseVaultPda] = PublicKey.findProgramAddressSync(
    [Buffer.from("house_vault")],
    programId
  );
  return houseVaultPda;
}

async function main() {
  const provider = anchor.AnchorProvider.env();
  anchor.setProvider(provider);
  const program = anchor.workspace.Blackjack as Program<Blackjack>;
  const player = provider.wallet;

  const [houseConfigPda] = PublicKey.findProgramAddressSync(
    [Buffer.from("house_config")],
    program.programId
  );

  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  console.log("\n\x1b[33m♠ ♥ ♣ ♦  SOLANA BLACKJACK  ♦ ♣ ♥ ♠\x1b[0m\n");

  const balance = await provider.connection.getBalance(player.publicKey);
  console.log(`Wallet: ${player.publicKey.toBase58()}`);
  console.log(`Balance: ${balance / LAMPORTS_PER_SOL} SOL\n`);

  // Ensure house config exists
  let houseConfig: any = null;
  try {
    houseConfig = await program.account.houseConfig.fetch(houseConfigPda);
    console.log(`House config: min=${houseConfig.minBet.toNumber() / LAMPORTS_PER_SOL} SOL, max=${houseConfig.maxBet.toNumber() / LAMPORTS_PER_SOL} SOL\n`);
  } catch {
    console.log("Initializing house config...");
    const minBet = 0.001 * LAMPORTS_PER_SOL;
    const maxBet = 100 * LAMPORTS_PER_SOL;
    await program.methods
      .initHouse(new anchor.BN(minBet), new anchor.BN(maxBet))
      .accounts({
        authority: player.publicKey,
        houseConfig: houseConfigPda,
        systemProgram: SystemProgram.programId,
      })
      .rpc();
    houseConfig = await program.account.houseConfig.fetch(houseConfigPda);
    console.log(`House config created: min=${houseConfig.minBet.toNumber() / LAMPORTS_PER_SOL} SOL, max=${houseConfig.maxBet.toNumber() / LAMPORTS_PER_SOL} SOL\n`);
  }

  // Game loop
  let gameCounter = Date.now();
  let playing = true;

  while (playing) {
    const betInput = await ask(rl, "Place your bet in SOL (e.g. 0.1): ");
    const betSol = parseFloat(betInput);
    if (isNaN(betSol) || betSol <= 0) {
      console.log("Invalid bet. Try again.");
      continue;
    }
    const betLamports = Math.floor(betSol * LAMPORTS_PER_SOL);

    const gameId = new anchor.BN(gameCounter++);
    const gamePda = deriveGamePda(player.publicKey, gameId, program.programId);
    const houseVaultPda = deriveHouseVaultPda(program.programId);

    console.log("\nShuffling and dealing...\n");
    try {
      await program.methods
        .createGame(gameId, new anchor.BN(betLamports))
        .accounts({
          player: player.publicKey,
          game: gamePda,
          houseVault: houseVaultPda,
          houseConfig: houseConfigPda,
          systemProgram: SystemProgram.programId,
        })
        .rpc();
    } catch (e: any) {
      console.log(`Error creating game: ${e.message}`);
      continue;
    }

    let game = await program.account.gameState.fetch(gamePda);
    let status = Object.keys(game.status)[0];

    // Player turn
    while (status === "playerTurn") {
      clearScreen();
      printTable(game, false);

      const pv = handValue(game.playerHand as number[], game.playerHandLen as number);
      if (pv === 21) {
        console.log("\n\x1b[33m21! Standing automatically.\x1b[0m");
        break;
      }

      const canDouble = game.playerHandLen === 2;
      const options = canDouble ? "(h)it / (s)tand / (d)ouble" : "(h)it / (s)tand";
      const action = await ask(rl, `\n${options}: `);

      try {
        if (action.toLowerCase().startsWith("h")) {
          await program.methods.hit().accounts({
            player: player.publicKey,
            game: gamePda,
          }).rpc();
        } else if (action.toLowerCase().startsWith("d") && canDouble) {
          await program.methods.doubleDown().accounts({
            player: player.publicKey,
            game: gamePda,
            houseVault: houseVaultPda,
            systemProgram: SystemProgram.programId,
          }).rpc();
        } else if (action.toLowerCase().startsWith("s")) {
          await program.methods.stand().accounts({
            player: player.publicKey,
            game: gamePda,
          }).rpc();
        } else {
          continue;
        }
      } catch (e: any) {
        console.log(`Error: ${e.message}`);
        continue;
      }

      game = await program.account.gameState.fetch(gamePda);
      status = Object.keys(game.status)[0];
    }

    // Show final result
    clearScreen();
    game = await program.account.gameState.fetch(gamePda);
    status = Object.keys(game.status)[0];
    printTable(game, true);

    const resultMessages: Record<string, string> = {
      playerBlackjack: "\x1b[33m★ BLACKJACK! You win 3:2! ★\x1b[0m",
      playerWon: "\x1b[32m✓ You win!\x1b[0m",
      dealerWon: "\x1b[31m✗ Dealer wins.\x1b[0m",
      push: "\x1b[36m= Push. Bet returned.\x1b[0m",
    };
    console.log(`\n${resultMessages[status] || status}\n`);

    // Settle
    const balBefore = await provider.connection.getBalance(player.publicKey);
    try {
      await program.methods.settle().accounts({
        player: player.publicKey,
        game: gamePda,
        houseConfig: houseConfigPda,
        houseVault: houseVaultPda,
        systemProgram: SystemProgram.programId,
      }).rpc();
    } catch (e: any) {
      console.log(`Settle error: ${e.message}`);
    }
    const balAfter = await provider.connection.getBalance(player.publicKey);
    const diff = (balAfter - balBefore) / LAMPORTS_PER_SOL;
    if (diff > 0) console.log(`Payout: +${diff.toFixed(4)} SOL`);

    // Close game to reclaim rent
    try {
      await program.methods.closeGame().accounts({
        player: player.publicKey,
        game: gamePda,
      }).rpc();
    } catch (_) {}

    const newBal = await provider.connection.getBalance(player.publicKey);
    console.log(`Balance: ${(newBal / LAMPORTS_PER_SOL).toFixed(4)} SOL\n`);

    const again = await ask(rl, "Play again? (y/n): ");
    if (!again.toLowerCase().startsWith("y")) {
      playing = false;
    }
  }

  console.log("\nThanks for playing! ♠\n");
  rl.close();
  process.exit(0);
}

main().catch(console.error);
