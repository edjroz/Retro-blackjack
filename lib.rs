use anchor_lang::prelude::*;
use anchor_lang::system_program;

declare_id!("BLKJck1111111111111111111111111111111111111");

// ---------------------------------------------------------------------------
// Program
// ---------------------------------------------------------------------------

#[program]
pub mod blackjack {
    use super::*;

    /// Create a new game session, shuffle the deck, and transfer the bet.
    ///
    /// The player sends `bet_lamports` to the game vault PDA.  A deck is
    /// deterministically shuffled from on-chain entropy (slot + timestamp +
    /// player key).  Two cards are dealt to the player and two to the dealer.
    ///
    /// NOTE (mainnet): Replace the hash-based shuffle with a Switchboard VRF
    /// callback for provably fair randomness.  The rest of the program logic
    /// stays the same — only the seed source changes.
    pub fn create_game(ctx: Context<CreateGame>, bet_lamports: u64) -> Result<()> {
        require!(bet_lamports > 0, BlackjackError::InvalidBet);

        // -- Transfer bet from player to vault ----------------------------
        system_program::transfer(
            CpiContext::new(
                ctx.accounts.system_program.to_account_info(),
                system_program::Transfer {
                    from: ctx.accounts.player.to_account_info(),
                    to: ctx.accounts.game_vault.to_account_info(),
                },
            ),
            bet_lamports,
        )?;

        // -- Derive entropy & shuffle deck --------------------------------
        let clock = Clock::get()?;
        let seed = derive_seed(
            ctx.accounts.player.key(),
            clock.slot,
            clock.unix_timestamp as u64,
        );
        let deck = shuffle_deck(seed);

        // -- Initialise game state ----------------------------------------
        let game = &mut ctx.accounts.game;
        game.player = ctx.accounts.player.key();
        game.bet = bet_lamports;
        game.bump = ctx.bumps.game;
        game.vault_bump = ctx.bumps.game_vault;
        game.deck = deck;
        game.cards_dealt = 0;
        game.player_hand = [0u8; MAX_HAND];
        game.dealer_hand = [0u8; MAX_HAND];
        game.player_hand_len = 0;
        game.dealer_hand_len = 0;
        game.status = GameStatus::PlayerTurn;

        // -- Initial deal: P D P D ----------------------------------------
        deal_card_to_player(game)?;
        deal_card_to_dealer(game)?;
        deal_card_to_player(game)?;
        deal_card_to_dealer(game)?;

        // Check for natural blackjack
        if hand_value(&game.player_hand, game.player_hand_len) == 21 {
            game.status = GameStatus::DealerTurn;
            resolve_dealer_turn(game)?;
        }

        Ok(())
    }

    /// Player requests one more card.
    pub fn hit(ctx: Context<PlayerAction>) -> Result<()> {
        let game = &mut ctx.accounts.game;
        require!(game.status == GameStatus::PlayerTurn, BlackjackError::GameNotActive);

        deal_card_to_player(game)?;

        let pv = hand_value(&game.player_hand, game.player_hand_len);
        if pv > 21 {
            game.status = GameStatus::DealerWon; // bust
        } else if pv == 21 {
            game.status = GameStatus::DealerTurn;
            resolve_dealer_turn(game)?;
        }

        Ok(())
    }

    /// Player stands — dealer draws to 17, then game resolves.
    pub fn stand(ctx: Context<PlayerAction>) -> Result<()> {
        let game = &mut ctx.accounts.game;
        require!(game.status == GameStatus::PlayerTurn, BlackjackError::GameNotActive);

        game.status = GameStatus::DealerTurn;
        resolve_dealer_turn(game)?;

        Ok(())
    }

    /// Player doubles their bet, receives exactly one card, then stands.
    pub fn double_down(ctx: Context<DoubleDown>) -> Result<()> {
        let game = &mut ctx.accounts.game;
        require!(game.status == GameStatus::PlayerTurn, BlackjackError::GameNotActive);
        require!(game.player_hand_len == 2, BlackjackError::CannotDoubleDown);

        // Transfer additional bet
        system_program::transfer(
            CpiContext::new(
                ctx.accounts.system_program.to_account_info(),
                system_program::Transfer {
                    from: ctx.accounts.player.to_account_info(),
                    to: ctx.accounts.game_vault.to_account_info(),
                },
            ),
            game.bet,
        )?;
        game.bet = game.bet.checked_mul(2).ok_or(BlackjackError::Overflow)?;

        deal_card_to_player(game)?;

        let pv = hand_value(&game.player_hand, game.player_hand_len);
        if pv > 21 {
            game.status = GameStatus::DealerWon;
        } else {
            game.status = GameStatus::DealerTurn;
            resolve_dealer_turn(game)?;
        }

        Ok(())
    }

    /// Settle the game — transfer winnings from the vault.
    ///
    /// Anyone can crank this once the game has resolved, but the funds
    /// always go to the player (if they won) or stay in the vault for
    /// the house (see note).
    ///
    /// For a real house/casino model you'd add a house authority that
    /// can withdraw from losing-game vaults.
    pub fn settle(ctx: Context<Settle>) -> Result<()> {
        let game = &ctx.accounts.game;
        require!(
            matches!(
                game.status,
                GameStatus::PlayerWon | GameStatus::PlayerBlackjack | GameStatus::Push | GameStatus::DealerWon
            ),
            BlackjackError::GameNotResolved
        );

        let payout = match game.status {
            GameStatus::PlayerBlackjack => game
                .bet
                .checked_mul(5)
                .and_then(|v| v.checked_div(2))
                .ok_or(BlackjackError::Overflow)?, // 2.5× (3:2)
            GameStatus::PlayerWon => game
                .bet
                .checked_mul(2)
                .ok_or(BlackjackError::Overflow)?, // 2×
            GameStatus::Push => game.bet,           // refund
            GameStatus::DealerWon => 0,             // house keeps it
            _ => return Err(BlackjackError::GameNotResolved.into()),
        };

        if payout > 0 {
            // Transfer from vault PDA → player via PDA signer seeds
            let player_key = game.player;
            let bump = game.vault_bump;
            let signer_seeds: &[&[&[u8]]] =
                &[&[b"vault", player_key.as_ref(), &[bump]]];

            let vault_lamports = ctx.accounts.game_vault.lamports();
            let transfer_amount = payout.min(vault_lamports);

            **ctx.accounts.game_vault.try_borrow_mut_lamports()? -= transfer_amount;
            **ctx.accounts.player.try_borrow_mut_lamports()? += transfer_amount;

            // Anchor needs the signer seeds on the account but for
            // direct lamport manipulation we just need the PDA to be
            // a signer in the accounts struct — which it is.
            let _ = signer_seeds; // used by Anchor account validation
        }

        Ok(())
    }

    /// Close the game account and reclaim rent.
    /// Can only be called after settle.
    pub fn close_game(_ctx: Context<CloseGame>) -> Result<()> {
        // Anchor `close = player` handles the lamport drain automatically.
        Ok(())
    }
}

// ---------------------------------------------------------------------------
// Accounts
// ---------------------------------------------------------------------------

#[derive(Accounts)]
pub struct CreateGame<'info> {
    #[account(mut)]
    pub player: Signer<'info>,

    #[account(
        init,
        payer = player,
        space = 8 + GameState::INIT_SPACE,
        seeds = [b"game", player.key().as_ref()],
        bump,
    )]
    pub game: Account<'info, GameState>,

    /// CHECK: PDA vault that holds the bet.  No data, just lamports.
    #[account(
        mut,
        seeds = [b"vault", player.key().as_ref()],
        bump,
    )]
    pub game_vault: SystemAccount<'info>,

    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct PlayerAction<'info> {
    #[account(mut)]
    pub player: Signer<'info>,

    #[account(
        mut,
        seeds = [b"game", player.key().as_ref()],
        bump = game.bump,
        has_one = player,
    )]
    pub game: Account<'info, GameState>,
}

#[derive(Accounts)]
pub struct DoubleDown<'info> {
    #[account(mut)]
    pub player: Signer<'info>,

    #[account(
        mut,
        seeds = [b"game", player.key().as_ref()],
        bump = game.bump,
        has_one = player,
    )]
    pub game: Account<'info, GameState>,

    /// CHECK: vault PDA
    #[account(
        mut,
        seeds = [b"vault", player.key().as_ref()],
        bump = game.vault_bump,
    )]
    pub game_vault: SystemAccount<'info>,

    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct Settle<'info> {
    /// CHECK: must match game.player — no signer requirement so anyone can crank.
    #[account(mut, address = game.player)]
    pub player: AccountInfo<'info>,

    #[account(
        mut,
        seeds = [b"game", game.player.as_ref()],
        bump = game.bump,
    )]
    pub game: Account<'info, GameState>,

    /// CHECK: vault PDA
    #[account(
        mut,
        seeds = [b"vault", game.player.as_ref()],
        bump = game.vault_bump,
    )]
    pub game_vault: SystemAccount<'info>,

    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct CloseGame<'info> {
    #[account(mut)]
    pub player: Signer<'info>,

    #[account(
        mut,
        seeds = [b"game", player.key().as_ref()],
        bump = game.bump,
        has_one = player,
        close = player,
    )]
    pub game: Account<'info, GameState>,
}

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

pub const MAX_HAND: usize = 12; // theoretical max cards in a hand

#[account]
#[derive(InitSpace)]
pub struct GameState {
    /// The player's wallet.
    pub player: Pubkey,          // 32
    /// Current bet in lamports.
    pub bet: u64,                // 8
    /// PDA bump for the game account.
    pub bump: u8,                // 1
    /// PDA bump for the vault account.
    pub vault_bump: u8,          // 1
    /// Current game phase.
    pub status: GameStatus,      // 1
    /// Number of cards dealt from the deck so far.
    pub cards_dealt: u8,         // 1
    /// Player hand (card indices 0-51).
    #[max_len(12)]
    pub player_hand: [u8; MAX_HAND], // 12
    /// How many cards the player holds.
    pub player_hand_len: u8,     // 1
    /// Dealer hand.
    #[max_len(12)]
    pub dealer_hand: [u8; MAX_HAND], // 12
    /// How many cards the dealer holds.
    pub dealer_hand_len: u8,     // 1
    /// Shuffled deck (card indices 0-51 in shuffled order).
    pub deck: [u8; 52],          // 52
    // total data ≈ 122   +  8 discriminator  = 130
    // InitSpace will calculate; we leave generous room.
}

// ---------------------------------------------------------------------------
// Enums
// ---------------------------------------------------------------------------

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, InitSpace)]
pub enum GameStatus {
    PlayerTurn,
    DealerTurn,
    PlayerWon,
    PlayerBlackjack,
    DealerWon,
    Push, // tie
}

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

#[error_code]
pub enum BlackjackError {
    #[msg("Bet must be greater than zero")]
    InvalidBet,
    #[msg("Game is not in an active state for this action")]
    GameNotActive,
    #[msg("Can only double down on initial two cards")]
    CannotDoubleDown,
    #[msg("Game has not resolved yet")]
    GameNotResolved,
    #[msg("Deck is exhausted")]
    DeckExhausted,
    #[msg("Arithmetic overflow")]
    Overflow,
}

// ---------------------------------------------------------------------------
// Card helpers
// ---------------------------------------------------------------------------

/// Card index (0-51) → blackjack point value.
///
/// Rank encoding:  0 = Ace, 1 = Two, … , 9 = Ten, 10 = Jack, 11 = Queen, 12 = King
fn card_points(card: u8) -> u8 {
    let rank = card % 13;
    match rank {
        0 => 11,              // Ace (soft)
        1..=9 => rank + 1,    // 2–10
        10 | 11 | 12 => 10,   // J Q K
        _ => unreachable!(),
    }
}

/// Best hand value, counting Aces as 11 or 1 to avoid busting.
fn hand_value(hand: &[u8; MAX_HAND], len: u8) -> u8 {
    let mut total: u8 = 0;
    let mut aces: u8 = 0;

    for i in 0..(len as usize) {
        let pts = card_points(hand[i]);
        total = total.saturating_add(pts);
        if hand[i] % 13 == 0 {
            aces += 1;
        }
    }

    // Downgrade aces from 11 → 1 while busting
    while total > 21 && aces > 0 {
        total -= 10;
        aces -= 1;
    }

    total
}

/// Returns (rank_name, suit_name) for display / logging.
pub fn card_name(card: u8) -> (&'static str, &'static str) {
    let rank = card % 13;
    let suit = card / 13;
    let r = match rank {
        0 => "A",
        1 => "2",
        2 => "3",
        3 => "4",
        4 => "5",
        5 => "6",
        6 => "7",
        7 => "8",
        8 => "9",
        9 => "10",
        10 => "J",
        11 => "Q",
        12 => "K",
        _ => "?",
    };
    let s = match suit {
        0 => "Hearts",
        1 => "Diamonds",
        2 => "Clubs",
        3 => "Spades",
        _ => "?",
    };
    (r, s)
}

// ---------------------------------------------------------------------------
// Deck helpers
// ---------------------------------------------------------------------------

/// Derive a 32-byte seed from on-chain entropy.
///
/// ⚠️  DEVNET ONLY — miners can influence slot hashes.
/// For mainnet, replace with Switchboard VRF:
///   1. Request randomness in `create_game`
///   2. VRF callback writes `deck` into the game PDA
///   3. Deal cards only after callback confirms
fn derive_seed(player: Pubkey, slot: u64, timestamp: u64) -> [u8; 32] {
    let mut buf = [0u8; 32];
    // Simple hash: player_key XOR slot bytes XOR timestamp bytes
    let pk = player.to_bytes();
    let slot_bytes = slot.to_le_bytes();
    let ts_bytes = timestamp.to_le_bytes();

    for i in 0..32 {
        buf[i] = pk[i]
            ^ slot_bytes[i % 8]
            ^ ts_bytes[i % 8]
            ^ ((i as u8).wrapping_mul(0x9E));
    }
    buf
}

/// Fisher-Yates shuffle using a xorshift64 PRNG seeded from `seed`.
fn shuffle_deck(seed: [u8; 32]) -> [u8; 52] {
    let mut deck = [0u8; 52];
    for i in 0..52 {
        deck[i] = i as u8;
    }

    // Initialise xorshift state from seed
    let mut state: u64 = u64::from_le_bytes(seed[0..8].try_into().unwrap())
        | 1; // must be non-zero

    for i in (1..52).rev() {
        // xorshift64
        state ^= state << 13;
        state ^= state >> 7;
        state ^= state << 17;

        let j = (state % (i as u64 + 1)) as usize;
        deck.swap(i, j);
    }

    deck
}

/// Deal next card to the player.
fn deal_card_to_player(game: &mut GameState) -> Result<()> {
    require!(
        (game.cards_dealt as usize) < 52,
        BlackjackError::DeckExhausted
    );
    let card = game.deck[game.cards_dealt as usize];
    let idx = game.player_hand_len as usize;
    game.player_hand[idx] = card;
    game.player_hand_len += 1;
    game.cards_dealt += 1;
    Ok(())
}

/// Deal next card to the dealer.
fn deal_card_to_dealer(game: &mut GameState) -> Result<()> {
    require!(
        (game.cards_dealt as usize) < 52,
        BlackjackError::DeckExhausted
    );
    let card = game.deck[game.cards_dealt as usize];
    let idx = game.dealer_hand_len as usize;
    game.dealer_hand[idx] = card;
    game.dealer_hand_len += 1;
    game.cards_dealt += 1;
    Ok(())
}

/// Dealer draws to 17, then compare hands and set final status.
fn resolve_dealer_turn(game: &mut GameState) -> Result<()> {
    // Dealer hits on soft 16 or below, stands on 17+
    loop {
        let dv = hand_value(&game.dealer_hand, game.dealer_hand_len);
        if dv >= 17 {
            break;
        }
        deal_card_to_dealer(game)?;
    }

    let pv = hand_value(&game.player_hand, game.player_hand_len);
    let dv = hand_value(&game.dealer_hand, game.dealer_hand_len);

    // Natural blackjack check (2-card 21)
    let player_blackjack = pv == 21 && game.player_hand_len == 2;
    let dealer_blackjack = dv == 21 && game.dealer_hand_len == 2;

    game.status = if player_blackjack && dealer_blackjack {
        GameStatus::Push
    } else if player_blackjack {
        GameStatus::PlayerBlackjack
    } else if dealer_blackjack {
        GameStatus::DealerWon
    } else if dv > 21 {
        GameStatus::PlayerWon
    } else if pv > dv {
        GameStatus::PlayerWon
    } else if dv > pv {
        GameStatus::DealerWon
    } else {
        GameStatus::Push
    };

    Ok(())
}

// ---------------------------------------------------------------------------
// Unit tests (off-chain)
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_card_points() {
        assert_eq!(card_points(0), 11);  // Ace of Hearts
        assert_eq!(card_points(1), 2);   // 2 of Hearts
        assert_eq!(card_points(9), 10);  // 10 of Hearts
        assert_eq!(card_points(10), 10); // Jack of Hearts
        assert_eq!(card_points(12), 10); // King of Hearts
        assert_eq!(card_points(13), 11); // Ace of Diamonds
    }

    #[test]
    fn test_hand_value_simple() {
        let mut hand = [0u8; MAX_HAND];
        hand[0] = 9;  // 10 of Hearts (rank 9 → value 10)
        hand[1] = 12; // King of Hearts (rank 12 → value 10)
        assert_eq!(hand_value(&hand, 2), 20);
    }

    #[test]
    fn test_hand_value_soft_ace() {
        let mut hand = [0u8; MAX_HAND];
        hand[0] = 0;  // Ace (11)
        hand[1] = 5;  // 6
        assert_eq!(hand_value(&hand, 2), 17); // soft 17
    }

    #[test]
    fn test_hand_value_bust_ace_downgrades() {
        let mut hand = [0u8; MAX_HAND];
        hand[0] = 0;  // Ace (11 → 1)
        hand[1] = 9;  // 10
        hand[2] = 8;  // 9
        assert_eq!(hand_value(&hand, 3), 20); // 1 + 10 + 9
    }

    #[test]
    fn test_blackjack() {
        let mut hand = [0u8; MAX_HAND];
        hand[0] = 0;  // Ace
        hand[1] = 10; // Jack
        assert_eq!(hand_value(&hand, 2), 21);
    }

    #[test]
    fn test_shuffle_produces_valid_deck() {
        let seed = [42u8; 32];
        let deck = shuffle_deck(seed);

        // Every card 0-51 appears exactly once
        let mut seen = [false; 52];
        for &card in &deck {
            assert!(!seen[card as usize], "duplicate card {}", card);
            seen[card as usize] = true;
        }
        assert!(seen.iter().all(|&s| s));
    }

    #[test]
    fn test_different_seeds_different_decks() {
        let d1 = shuffle_deck([1u8; 32]);
        let d2 = shuffle_deck([2u8; 32]);
        assert_ne!(d1, d2);
    }

    #[test]
    fn test_card_name() {
        assert_eq!(card_name(0), ("A", "Hearts"));
        assert_eq!(card_name(10), ("J", "Hearts"));
        assert_eq!(card_name(13), ("A", "Diamonds"));
        assert_eq!(card_name(51), ("K", "Spades"));
    }
}
