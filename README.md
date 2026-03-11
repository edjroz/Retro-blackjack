# Solana Blackjack ♠️♥️

On-chain Blackjack game built with Anchor on Solana. Players wager SOL, cards
are dealt from a shuffled deck stored in a PDA, and winnings are settled
trustlessly.

## Architecture

```
┌─────────────────────────────────────────────────┐
│                  Frontend (Phase 2)              │
│   React + PixiJS · Game Boy pixel art style      │
│   Wallet adapter · TX signing · State polling    │
└────────────────────┬────────────────────────────┘
                     │  RPC (devnet)
┌────────────────────▼────────────────────────────┐
│              Solana Program (Anchor)             │
│                                                  │
│  create_game ── shuffle deck, deal 4 cards,      │
│                 transfer bet → vault PDA          │
│  hit ────────── deal 1 card to player             │
│  stand ──────── dealer draws to 17, resolve       │
│  double_down ── double bet, 1 card, then stand    │
│  settle ─────── pay winner from vault             │
│  close_game ─── reclaim rent                      │
│                                                  │
│  State: GameState PDA per player                 │
│  Vault: SystemAccount PDA holding wager          │
└──────────────────────────────────────────────────┘
```

## Card Encoding

Cards are `u8` values from 0 to 51:

| Value | Card       | Calculation          |
|-------|------------|----------------------|
| 0     | A♥         | rank=0%13, suit=0/13 |
| 1     | 2♥         | rank=1%13, suit=0/13 |
| 12    | K♥         | rank=12%13           |
| 13    | A♦         | rank=0, suit=1       |
| 51    | K♠         | rank=12, suit=3      |

## Randomness

**Devnet (current):** Hash-based shuffle using `slot + timestamp + player_key`
as a seed for a xorshift64 PRNG driving Fisher-Yates. Adequate for testing
but not MEV-resistant.

**Mainnet (upgrade path):**
1. In `create_game`, request randomness from Switchboard VRF
2. VRF oracle calls back with verified random bytes
3. Use those bytes as the shuffle seed
4. Everything else stays the same

## Payout Table

| Outcome          | Payout           |
|------------------|------------------|
| Player Blackjack | 2.5× bet (3:2)   |
| Player Wins      | 2× bet           |
| Push (tie)       | 1× bet (refund)  |
| Dealer Wins      | 0 (house keeps)  |

## Setup

### Prerequisites

- Rust + Cargo
- Solana CLI (`solana-install init 1.18.x`)
- Anchor CLI (`cargo install --git https://github.com/coral-xyz/anchor avm && avm install 0.30.1`)
- Node.js 18+ and yarn

### Build & Test

```bash
# Generate a devnet keypair (if you don't have one)
solana-keygen new -o ~/.config/solana/id.json
solana config set --url devnet

# Airdrop some SOL for testing
solana airdrop 5

# Build the program
anchor build

# Run tests (starts local validator, deploys, runs test suite)
anchor test

# Deploy to devnet
anchor deploy
```

### Program ID

After `anchor build`, update the program ID:

```bash
# Get your program's keypair public key
solana address -k target/deploy/blackjack-keypair.json

# Update declare_id!() in lib.rs and Anchor.toml with the real address
anchor keys sync
```

## Game Flow

```
Player                          Program
  │                                │
  ├── create_game(bet: 0.1 SOL) ──►  Shuffle deck
  │                                │  Deal: P1 D1 P2 D2
  │                                │  Transfer 0.1 SOL → vault
  │◄── GameState { status: PlayerTurn, ... }
  │                                │
  ├── hit() ───────────────────────►  Deal card to player
  │◄── updated hand                │
  │                                │
  ├── stand() ─────────────────────►  Dealer draws to 17
  │                                │  Compare hands
  │◄── GameState { status: PlayerWon }
  │                                │
  ├── settle() ────────────────────►  Transfer vault → player
  │◄── SOL received                │
  │                                │
  ├── close_game() ────────────────►  Reclaim rent
  │◄── rent refund                 │
```

## Project Structure

```
solana-blackjack/
├── Anchor.toml              # Workspace config
├── Cargo.toml               # Rust workspace
├── programs/
│   └── blackjack/
│       ├── Cargo.toml
│       └── src/
│           └── lib.rs       # ← All program logic
├── tests/
│   └── blackjack.ts         # Integration tests
├── package.json
└── tsconfig.json
```

## Next Steps

- [ ] **Phase 2:** Frontend — React + PixiJS Game Boy-style renderer
- [ ] **Switchboard VRF** integration for mainnet randomness
- [ ] **House authority** — let a house wallet fund the vault and collect losses
- [ ] **Multi-game support** — add a `game_id` seed to allow concurrent games
- [ ] **Insurance / split** — additional blackjack rules
- [ ] **Event emission** — emit Anchor events for frontend subscriptions
