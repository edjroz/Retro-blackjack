# Retro Blackjack

On-chain Retro Blackjack dApp built with Anchor on Solana, featuring a Game Boy-era
pixel art frontend.

## Status

- **Smart contract**: Fully functional (Anchor 0.30.1) — create, hit, stand, double down, settle, close, replay
- **Frontend**: React + PixiJS at 160×144 logical resolution with Game Boy aesthetic
- **Session keys**: Delegated signing for frictionless gameplay
- **Escrow system**: Deposit SOL to escrow, bet from escrow balance
- **Animations**: Card deal/flip, chip toss, win particles, screen shake, celebration bounce
- **Mobile**: Responsive scaling with D-pad overlay (A/B + directional)
- **Game history**: On-chain tx tracking with Explorer links
- **Palette themes**: 4 palettes + bonus "teal", persisted to localStorage
- **Randomness**: Hash-based PRNG (devnet) — Switchboard VRF planned for mainnet

## Architecture

```
┌─────────────────────────────────────────────────┐
│              Frontend (React + Vite)             │
│   PixiJS · Game Boy pixel art · 160×144 res      │
│   Wallet adapter · Session keys · Escrow mgmt    │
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
│  House: HouseConfig PDA + house vault            │
└──────────────────────────────────────────────────┘
```

## Tech Stack

| Layer | Technology |
|-------|-----------|
| Smart contract | Anchor 0.30.1 (Rust) |
| Blockchain | Solana (devnet → mainnet) |
| Frontend | React + TypeScript + Vite + PixiJS |
| Wallet | @solana/wallet-adapter-react |
| Font | Press Start 2P |
| Audio | Web Audio API (generated 8-bit sounds) |

## Card Encoding

Cards are `u8` values 0–51: `rank = card % 13`, `suit = card / 13`.

## Payout Table

| Outcome | Payout |
|---------|--------|
| Player Blackjack | 2.5× bet (3:2) |
| Player Wins | 2× bet |
| Push (tie) | 1× bet (refund) |
| Dealer Wins | 0 (house keeps) |

## Setup

### Prerequisites

- Rust + Cargo
- Solana CLI (`solana-install init 1.18.x`)
- Anchor CLI (`cargo install --git https://github.com/coral-xyz/anchor avm && avm install 0.30.1`)
- Node.js 18+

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

### Run Locally

```bash
# 1. Start local validator + deploy program
anchor localnet

# 2. Initialize the house vault (one-time)
npx ts-node play.ts init-house

# 3. Start the frontend dev server
cd app
npm install
npm run dev        # opens http://localhost:5173

# 4. Connect a browser wallet (Phantom / Backpack) pointed at
#    http://127.0.0.1:8899, airdrop yourself some SOL, and play!
```

> **Tip:** The frontend reads `VITE_RPC_URL` from `.env` (defaults to
> `http://127.0.0.1:8899`). Set it to a devnet/mainnet RPC to test
> against a live cluster.

### Program ID

After `anchor build`, update the program ID:

```bash
solana address -k target/deploy/blackjack-keypair.json
anchor keys sync
```

## Project Structure

```
Blackjack/
├── Anchor.toml              # Workspace config
├── Cargo.toml               # Rust workspace
├── programs/
│   └── blackjack/
│       └── src/lib.rs       # All program logic
├── target/
│   ├── idl/blackjack.json   # Generated IDL
│   └── types/blackjack.ts   # Generated TS types
├── tests/
│   └── blackjack.ts         # Integration tests
├── play.ts                  # CLI helper (init-house, play, etc.)
├── app/
│   ├── src/
│   │   ├── components/      # GameScreen, TitleScreen, etc.
│   │   ├── hooks/           # useBlackjack, useSession, useEscrow, ...
│   │   └── lib/             # cardUtils, explorer, audio
│   ├── public/              # Static assets
│   └── vite.config.ts
└── package.json
```

## Roadmap

- [ ] Switchboard VRF integration for mainnet randomness
- [ ] Dedicated RPC provider + multisig deployment
- [ ] Insurance / split rules
- [ ] Event emission for real-time subscriptions
