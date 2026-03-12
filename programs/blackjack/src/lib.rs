use anchor_lang::prelude::*;
use anchor_lang::system_program;

declare_id!("ArqiuxBv1qrCCnaRZJuZYwuSsFwC54Rqat9RvkYZBGrk");

// ---------------------------------------------------------------------------
// Program
// ---------------------------------------------------------------------------

#[program]
pub mod blackjack {
    use super::*;

    /// Initialise the house configuration and vault PDAs.
    /// Called once by the house authority to set bet limits.
    pub fn init_house(
        ctx: Context<InitHouse>,
        min_bet: u64,
        max_bet: u64,
    ) -> Result<()> {
        require!(min_bet > 0, BlackjackError::InvalidBet);
        require!(max_bet >= min_bet, BlackjackError::InvalidBet);

        let config = &mut ctx.accounts.house_config;
        config.authority = ctx.accounts.authority.key();
        config.min_bet = min_bet;
        config.max_bet = max_bet;
        config.bump = ctx.bumps.house_config;
        config.vault_bump = ctx.bumps.house_vault;

        Ok(())
    }

    /// Update house configuration (authority only).
    pub fn update_house(
        ctx: Context<UpdateHouse>,
        min_bet: u64,
        max_bet: u64,
    ) -> Result<()> {
        require!(min_bet > 0, BlackjackError::InvalidBet);
        require!(max_bet >= min_bet, BlackjackError::InvalidBet);

        let config = &mut ctx.accounts.house_config;
        config.min_bet = min_bet;
        config.max_bet = max_bet;

        Ok(())
    }

    /// Deposit SOL into the house vault. Anyone can call this.
    pub fn deposit(ctx: Context<Deposit>, amount: u64) -> Result<()> {
        require!(amount > 0, BlackjackError::InvalidBet);

        system_program::transfer(
            CpiContext::new(
                ctx.accounts.system_program.to_account_info(),
                system_program::Transfer {
                    from: ctx.accounts.depositor.to_account_info(),
                    to: ctx.accounts.house_vault.to_account_info(),
                },
            ),
            amount,
        )?;

        Ok(())
    }

    // -----------------------------------------------------------------------
    // Session & Escrow instructions
    // -----------------------------------------------------------------------

    /// Create an ephemeral session delegating signing to a delegate key.
    pub fn create_session(ctx: Context<CreateSession>, valid_until: i64) -> Result<()> {
        let clock = Clock::get()?;
        require!(valid_until > clock.unix_timestamp, BlackjackError::SessionExpired);
        let max_validity = clock.unix_timestamp + MAX_SESSION_DURATION;
        require!(valid_until <= max_validity, BlackjackError::SessionTooLong);

        let session = &mut ctx.accounts.session;
        session.authority = ctx.accounts.player.key();
        session.delegate = ctx.accounts.delegate.key();
        session.valid_until = valid_until;
        session.bump = ctx.bumps.session;

        Ok(())
    }

    /// Revoke a session, closing the PDA and returning rent to the player.
    pub fn revoke_session(ctx: Context<RevokeSession>) -> Result<()> {
        require!(
            ctx.accounts.session.authority == ctx.accounts.player.key(),
            BlackjackError::Unauthorized
        );
        Ok(())
    }

    /// Deposit SOL from player wallet into their escrow PDA.
    pub fn deposit_escrow(ctx: Context<DepositEscrow>, amount: u64) -> Result<()> {
        require!(amount > 0, BlackjackError::InvalidBet);

        system_program::transfer(
            CpiContext::new(
                ctx.accounts.system_program.to_account_info(),
                system_program::Transfer {
                    from: ctx.accounts.player.to_account_info(),
                    to: ctx.accounts.player_escrow.to_account_info(),
                },
            ),
            amount,
        )?;

        Ok(())
    }

    /// Withdraw SOL from player escrow PDA back to their wallet.
    pub fn withdraw_escrow(ctx: Context<WithdrawEscrow>, amount: u64) -> Result<()> {
        require!(amount > 0, BlackjackError::InvalidBet);
        let escrow_balance = ctx.accounts.player_escrow.lamports();
        require!(amount <= escrow_balance, BlackjackError::InsufficientEscrow);

        let player_key = ctx.accounts.player.key();
        let bump = ctx.bumps.player_escrow;
        let signer_seeds: &[&[&[u8]]] = &[&[
            b"player_escrow",
            player_key.as_ref(),
            &[bump],
        ]];

        system_program::transfer(
            CpiContext::new_with_signer(
                ctx.accounts.system_program.to_account_info(),
                system_program::Transfer {
                    from: ctx.accounts.player_escrow.to_account_info(),
                    to: ctx.accounts.player.to_account_info(),
                },
                signer_seeds,
            ),
            amount,
        )?;

        Ok(())
    }

    // -----------------------------------------------------------------------
    // Game instructions
    // -----------------------------------------------------------------------

    /// Create a new game session. Bet is pulled from player escrow PDA.
    ///
    /// In local-testing mode: immediately shuffles and deals (synchronous).
    /// In production mode: sets status to AwaitingVrf, expecting a follow-up
    /// call to `start_game` after VRF fulfillment.
    pub fn create_game(
        ctx: Context<CreateGame>,
        game_id: u64,
        bet_lamports: u64,
    ) -> Result<()> {
        // Validate session/signer auth
        verify_auth(
            ctx.accounts.signer.key,
            &ctx.accounts.player.key(),
            &ctx.accounts.session,
        )?;

        require!(bet_lamports > 0, BlackjackError::InvalidBet);

        // Validate bet against house config
        let config = &ctx.accounts.house_config;
        require!(
            bet_lamports >= config.min_bet,
            BlackjackError::BetTooSmall
        );
        require!(
            bet_lamports <= config.max_bet,
            BlackjackError::BetTooLarge
        );

        // Check house vault can cover the max potential payout (2.5x for blackjack).
        let max_house_risk = bet_lamports
            .checked_mul(3)
            .and_then(|v| v.checked_div(2))
            .ok_or(BlackjackError::Overflow)?;
        let vault_balance = ctx.accounts.house_vault.lamports();
        require!(
            vault_balance >= max_house_risk,
            BlackjackError::HouseUnderfunded
        );

        // Check escrow has enough for the bet
        let escrow_balance = ctx.accounts.player_escrow.lamports();
        require!(escrow_balance >= bet_lamports, BlackjackError::InsufficientEscrow);

        // Transfer bet from player escrow to house vault (PDA-signed)
        let player_key = ctx.accounts.player.key();
        let escrow_bump = ctx.bumps.player_escrow;
        let signer_seeds: &[&[&[u8]]] = &[&[
            b"player_escrow",
            player_key.as_ref(),
            &[escrow_bump],
        ]];

        system_program::transfer(
            CpiContext::new_with_signer(
                ctx.accounts.system_program.to_account_info(),
                system_program::Transfer {
                    from: ctx.accounts.player_escrow.to_account_info(),
                    to: ctx.accounts.house_vault.to_account_info(),
                },
                signer_seeds,
            ),
            bet_lamports,
        )?;

        // Initialise game state
        let game = &mut ctx.accounts.game;
        game.player = ctx.accounts.player.key();
        game.game_id = game_id;
        game.bet = bet_lamports;
        game.bump = ctx.bumps.game;
        game.deck = [0u8; 52];
        game.cards_dealt = 0;
        game.player_hand = [0u8; MAX_HAND];
        game.dealer_hand = [0u8; MAX_HAND];
        game.player_hand_len = 0;
        game.dealer_hand_len = 0;
        game.settled = false;
        game.vrf_seed = [0u8; 32];

        #[cfg(feature = "local-testing")]
        {
            // Mock randomness: derive from clock (NOT secure, for testing only)
            let clock = Clock::get()?;
            let seed = derive_seed(
                ctx.accounts.player.key(),
                clock.slot,
                clock.unix_timestamp as u64,
            );
            game.vrf_seed = seed;
            game.deck = shuffle_deck(seed);
            game.status = GameStatus::PlayerTurn;

            // Initial deal: P D P D
            deal_card_to_player(game)?;
            deal_card_to_dealer(game)?;
            deal_card_to_player(game)?;
            deal_card_to_dealer(game)?;

            // Check for natural blackjack
            if hand_value(&game.player_hand, game.player_hand_len) == 21 {
                game.status = GameStatus::DealerTurn;
                resolve_dealer_turn(game)?;
            }
        }

        #[cfg(not(feature = "local-testing"))]
        {
            game.status = GameStatus::AwaitingVrf;
        }

        // Emit event
        emit!(GameCreated {
            player: game.player,
            game_id,
            bet: bet_lamports,
            player_hand: [game.player_hand[0], game.player_hand[1]],
            dealer_up_card: game.dealer_hand[0],
            status: game.status,
        });

        Ok(())
    }

    /// Start the game after VRF fulfillment.
    ///
    /// In local-testing mode: no-op (create_game already dealt).
    /// In production: reads the VRF result, shuffles deck, and deals.
    pub fn start_game(ctx: Context<StartGame>, vrf_seed: [u8; 32]) -> Result<()> {
        let game = &mut ctx.accounts.game;

        #[cfg(feature = "local-testing")]
        {
            let _ = vrf_seed;
            require!(
                game.status == GameStatus::PlayerTurn
                    || matches!(game.status, GameStatus::PlayerWon | GameStatus::PlayerBlackjack | GameStatus::DealerWon | GameStatus::Push),
                BlackjackError::GameNotActive
            );
            return Ok(());
        }

        #[cfg(not(feature = "local-testing"))]
        {
            require!(
                game.status == GameStatus::AwaitingVrf,
                BlackjackError::GameNotActive
            );

            game.vrf_seed = vrf_seed;
            game.deck = shuffle_deck(vrf_seed);
            game.status = GameStatus::PlayerTurn;

            deal_card_to_player(game)?;
            deal_card_to_dealer(game)?;
            deal_card_to_player(game)?;
            deal_card_to_dealer(game)?;

            if hand_value(&game.player_hand, game.player_hand_len) == 21 {
                game.status = GameStatus::DealerTurn;
                resolve_dealer_turn(game)?;
            }

            emit!(GameCreated {
                player: game.player,
                game_id: game.game_id,
                bet: game.bet,
                player_hand: [game.player_hand[0], game.player_hand[1]],
                dealer_up_card: game.dealer_hand[0],
                status: game.status,
            });

            Ok(())
        }
    }

    /// Player requests one more card.
    pub fn hit(ctx: Context<PlayerAction>) -> Result<()> {
        verify_auth(
            ctx.accounts.signer.key,
            &ctx.accounts.player.key(),
            &ctx.accounts.session,
        )?;

        let game = &mut ctx.accounts.game;
        require!(game.status == GameStatus::PlayerTurn, BlackjackError::GameNotActive);

        deal_card_to_player(game)?;

        let card = game.player_hand[(game.player_hand_len - 1) as usize];
        let pv = hand_value(&game.player_hand, game.player_hand_len);

        if pv > 21 {
            game.status = GameStatus::DealerWon;
        } else if pv == 21 {
            game.status = GameStatus::DealerTurn;
            resolve_dealer_turn(game)?;
        }

        emit!(CardDealt {
            player: game.player,
            game_id: game.game_id,
            card,
            to: String::from("player"),
            hand_value: pv,
        });

        Ok(())
    }

    /// Player stands — dealer draws to 17, then game resolves.
    pub fn stand(ctx: Context<PlayerAction>) -> Result<()> {
        verify_auth(
            ctx.accounts.signer.key,
            &ctx.accounts.player.key(),
            &ctx.accounts.session,
        )?;

        let game = &mut ctx.accounts.game;
        require!(game.status == GameStatus::PlayerTurn, BlackjackError::GameNotActive);

        game.status = GameStatus::DealerTurn;
        resolve_dealer_turn(game)?;

        let pv = hand_value(&game.player_hand, game.player_hand_len);
        let dv = hand_value(&game.dealer_hand, game.dealer_hand_len);

        emit!(GameResolved {
            player: game.player,
            game_id: game.game_id,
            result: status_to_string(game.status),
            player_value: pv,
            dealer_value: dv,
            payout: compute_payout(game.bet, game.status)?,
        });

        Ok(())
    }

    /// Player doubles their bet, receives exactly one card, then stands.
    /// Additional bet is pulled from player escrow PDA.
    pub fn double_down(ctx: Context<DoubleDown>) -> Result<()> {
        verify_auth(
            ctx.accounts.signer.key,
            &ctx.accounts.player.key(),
            &ctx.accounts.session,
        )?;

        let game = &mut ctx.accounts.game;
        require!(game.status == GameStatus::PlayerTurn, BlackjackError::GameNotActive);
        require!(game.player_hand_len == 2, BlackjackError::CannotDoubleDown);

        // Check house vault can cover the additional risk
        let additional_risk = game.bet
            .checked_mul(3)
            .and_then(|v| v.checked_div(2))
            .ok_or(BlackjackError::Overflow)?;
        let vault_balance = ctx.accounts.house_vault.lamports();
        require!(
            vault_balance >= additional_risk,
            BlackjackError::HouseUnderfunded
        );

        // Check escrow has enough for the additional bet
        let escrow_balance = ctx.accounts.player_escrow.lamports();
        require!(escrow_balance >= game.bet, BlackjackError::InsufficientEscrow);

        // Transfer additional bet from escrow to house vault (PDA-signed)
        let player_key = ctx.accounts.player.key();
        let escrow_bump = ctx.bumps.player_escrow;
        let signer_seeds: &[&[&[u8]]] = &[&[
            b"player_escrow",
            player_key.as_ref(),
            &[escrow_bump],
        ]];

        system_program::transfer(
            CpiContext::new_with_signer(
                ctx.accounts.system_program.to_account_info(),
                system_program::Transfer {
                    from: ctx.accounts.player_escrow.to_account_info(),
                    to: ctx.accounts.house_vault.to_account_info(),
                },
                signer_seeds,
            ),
            game.bet,
        )?;
        game.bet = game.bet.checked_mul(2).ok_or(BlackjackError::Overflow)?;

        deal_card_to_player(game)?;

        let card = game.player_hand[(game.player_hand_len - 1) as usize];
        let pv = hand_value(&game.player_hand, game.player_hand_len);

        if pv > 21 {
            game.status = GameStatus::DealerWon;
        } else {
            game.status = GameStatus::DealerTurn;
            resolve_dealer_turn(game)?;
        }

        emit!(CardDealt {
            player: game.player,
            game_id: game.game_id,
            card,
            to: String::from("player"),
            hand_value: pv,
        });

        let dv = hand_value(&game.dealer_hand, game.dealer_hand_len);
        emit!(GameResolved {
            player: game.player,
            game_id: game.game_id,
            result: status_to_string(game.status),
            player_value: pv,
            dealer_value: dv,
            payout: compute_payout(game.bet, game.status)?,
        });

        Ok(())
    }

    /// Settle the game — transfer winnings from the house vault to the player escrow.
    /// Can only be called once per game (enforced by `settled` flag).
    pub fn settle(ctx: Context<Settle>) -> Result<()> {
        let game = &mut ctx.accounts.game;
        require!(
            matches!(
                game.status,
                GameStatus::PlayerWon | GameStatus::PlayerBlackjack | GameStatus::Push | GameStatus::DealerWon
            ),
            BlackjackError::GameNotResolved
        );
        require!(!game.settled, BlackjackError::AlreadySettled);

        game.settled = true;

        let payout = compute_payout(game.bet, game.status)?;

        if payout > 0 {
            let bump = ctx.accounts.house_config.vault_bump;
            let signer_seeds: &[&[&[u8]]] = &[&[b"house_vault", &[bump]]];

            let vault_lamports = ctx.accounts.house_vault.lamports();
            let transfer_amount = payout.min(vault_lamports);

            system_program::transfer(
                CpiContext::new_with_signer(
                    ctx.accounts.system_program.to_account_info(),
                    system_program::Transfer {
                        from: ctx.accounts.house_vault.to_account_info(),
                        to: ctx.accounts.player_escrow.to_account_info(),
                    },
                    signer_seeds,
                ),
                transfer_amount,
            )?;
        }

        Ok(())
    }

    /// Close the game account and reclaim rent.
    /// Can only be called after settle.
    pub fn close_game(ctx: Context<CloseGame>) -> Result<()> {
        verify_auth(
            ctx.accounts.signer.key,
            &ctx.accounts.player.key(),
            &ctx.accounts.session,
        )?;
        Ok(())
    }
}

// ---------------------------------------------------------------------------
// Accounts
// ---------------------------------------------------------------------------

#[derive(Accounts)]
pub struct InitHouse<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,

    #[account(
        init,
        payer = authority,
        space = 8 + HouseConfig::INIT_SPACE,
        seeds = [b"house_config"],
        bump,
    )]
    pub house_config: Account<'info, HouseConfig>,

    /// CHECK: PDA vault for the house bankroll. No data, just lamports.
    #[account(
        mut,
        seeds = [b"house_vault"],
        bump,
    )]
    pub house_vault: SystemAccount<'info>,

    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct UpdateHouse<'info> {
    pub authority: Signer<'info>,

    #[account(
        mut,
        seeds = [b"house_config"],
        bump = house_config.bump,
        has_one = authority,
    )]
    pub house_config: Account<'info, HouseConfig>,
}

#[derive(Accounts)]
pub struct Deposit<'info> {
    #[account(mut)]
    pub depositor: Signer<'info>,

    /// CHECK: house vault PDA
    #[account(
        mut,
        seeds = [b"house_vault"],
        bump,
    )]
    pub house_vault: SystemAccount<'info>,

    pub system_program: Program<'info, System>,
}

// --- Session & Escrow accounts ---

#[derive(Accounts)]
pub struct CreateSession<'info> {
    #[account(mut)]
    pub player: Signer<'info>,

    /// CHECK: the delegate pubkey (ephemeral key), not validated beyond existence
    pub delegate: AccountInfo<'info>,

    #[account(
        init,
        payer = player,
        space = 8 + Session::INIT_SPACE,
        seeds = [b"session", player.key().as_ref(), delegate.key().as_ref()],
        bump,
    )]
    pub session: Account<'info, Session>,

    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct RevokeSession<'info> {
    #[account(mut)]
    pub player: Signer<'info>,

    #[account(
        mut,
        seeds = [b"session", player.key().as_ref(), session.delegate.as_ref()],
        bump = session.bump,
        constraint = session.authority == player.key() @ BlackjackError::Unauthorized,
        close = player,
    )]
    pub session: Account<'info, Session>,
}

#[derive(Accounts)]
pub struct DepositEscrow<'info> {
    #[account(mut)]
    pub player: Signer<'info>,

    /// CHECK: player escrow PDA — holds SOL for gameplay
    #[account(
        mut,
        seeds = [b"player_escrow", player.key().as_ref()],
        bump,
    )]
    pub player_escrow: SystemAccount<'info>,

    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct WithdrawEscrow<'info> {
    #[account(mut)]
    pub player: Signer<'info>,

    /// CHECK: player escrow PDA
    #[account(
        mut,
        seeds = [b"player_escrow", player.key().as_ref()],
        bump,
    )]
    pub player_escrow: SystemAccount<'info>,

    pub system_program: Program<'info, System>,
}

// --- Game accounts ---

#[derive(Accounts)]
#[instruction(game_id: u64)]
pub struct CreateGame<'info> {
    #[account(mut)]
    pub signer: Signer<'info>,

    /// CHECK: player wallet — validated by verify_auth (signer == player or valid session)
    pub player: AccountInfo<'info>,

    #[account(
        init,
        payer = signer,
        space = 8 + GameState::INIT_SPACE,
        seeds = [b"game", player.key().as_ref(), &game_id.to_le_bytes()],
        bump,
    )]
    pub game: Account<'info, GameState>,

    /// CHECK: player escrow PDA — bet source
    #[account(
        mut,
        seeds = [b"player_escrow", player.key().as_ref()],
        bump,
    )]
    pub player_escrow: SystemAccount<'info>,

    /// CHECK: house vault PDA
    #[account(
        mut,
        seeds = [b"house_vault"],
        bump,
    )]
    pub house_vault: SystemAccount<'info>,

    #[account(
        seeds = [b"house_config"],
        bump = house_config.bump,
    )]
    pub house_config: Account<'info, HouseConfig>,

    pub session: Option<Account<'info, Session>>,

    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct StartGame<'info> {
    #[account(mut)]
    pub player: Signer<'info>,

    #[account(
        mut,
        seeds = [b"game", player.key().as_ref(), &game.game_id.to_le_bytes()],
        bump = game.bump,
        has_one = player,
    )]
    pub game: Account<'info, GameState>,
}

#[derive(Accounts)]
pub struct PlayerAction<'info> {
    pub signer: Signer<'info>,

    /// CHECK: validated by verify_auth
    pub player: AccountInfo<'info>,

    #[account(
        mut,
        seeds = [b"game", player.key().as_ref(), &game.game_id.to_le_bytes()],
        bump = game.bump,
        has_one = player,
    )]
    pub game: Account<'info, GameState>,

    pub session: Option<Account<'info, Session>>,
}

#[derive(Accounts)]
pub struct DoubleDown<'info> {
    #[account(mut)]
    pub signer: Signer<'info>,

    /// CHECK: validated by verify_auth
    pub player: AccountInfo<'info>,

    #[account(
        mut,
        seeds = [b"game", player.key().as_ref(), &game.game_id.to_le_bytes()],
        bump = game.bump,
        has_one = player,
    )]
    pub game: Account<'info, GameState>,

    /// CHECK: player escrow PDA — additional bet source
    #[account(
        mut,
        seeds = [b"player_escrow", player.key().as_ref()],
        bump,
    )]
    pub player_escrow: SystemAccount<'info>,

    /// CHECK: house vault PDA
    #[account(
        mut,
        seeds = [b"house_vault"],
        bump,
    )]
    pub house_vault: SystemAccount<'info>,

    pub session: Option<Account<'info, Session>>,

    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct Settle<'info> {
    /// CHECK: must match game.player
    #[account(address = game.player)]
    pub player: AccountInfo<'info>,

    #[account(
        mut,
        seeds = [b"game", game.player.as_ref(), &game.game_id.to_le_bytes()],
        bump = game.bump,
    )]
    pub game: Account<'info, GameState>,

    #[account(
        seeds = [b"house_config"],
        bump = house_config.bump,
    )]
    pub house_config: Account<'info, HouseConfig>,

    /// CHECK: house vault PDA
    #[account(
        mut,
        seeds = [b"house_vault"],
        bump = house_config.vault_bump,
    )]
    pub house_vault: SystemAccount<'info>,

    /// CHECK: player escrow PDA — receives winnings
    #[account(
        mut,
        seeds = [b"player_escrow", game.player.as_ref()],
        bump,
    )]
    pub player_escrow: SystemAccount<'info>,

    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct CloseGame<'info> {
    pub signer: Signer<'info>,

    /// CHECK: validated by verify_auth, receives rent via close
    #[account(mut)]
    pub player: AccountInfo<'info>,

    #[account(
        mut,
        seeds = [b"game", player.key().as_ref(), &game.game_id.to_le_bytes()],
        bump = game.bump,
        has_one = player,
        close = player,
        constraint = game.settled @ BlackjackError::GameNotSettled,
    )]
    pub game: Account<'info, GameState>,

    pub session: Option<Account<'info, Session>>,
}

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

pub const MAX_HAND: usize = 12;
pub const MAX_SESSION_DURATION: i64 = 2 * 60 * 60; // 2 hours in seconds

#[account]
#[derive(InitSpace)]
pub struct HouseConfig {
    pub authority: Pubkey,   // 32
    pub min_bet: u64,        // 8
    pub max_bet: u64,        // 8
    pub bump: u8,            // 1
    pub vault_bump: u8,      // 1
}

#[account]
#[derive(InitSpace)]
pub struct GameState {
    pub player: Pubkey,              // 32
    pub game_id: u64,                // 8
    pub bet: u64,                    // 8
    pub bump: u8,                    // 1
    pub status: GameStatus,          // 1
    pub settled: bool,               // 1
    pub cards_dealt: u8,             // 1
    #[max_len(12)]
    pub player_hand: [u8; MAX_HAND], // 12
    pub player_hand_len: u8,         // 1
    #[max_len(12)]
    pub dealer_hand: [u8; MAX_HAND], // 12
    pub dealer_hand_len: u8,         // 1
    pub deck: [u8; 52],              // 52
    pub vrf_seed: [u8; 32],          // 32
}

#[account]
#[derive(InitSpace)]
pub struct Session {
    pub authority: Pubkey,   // 32 — player's real wallet
    pub delegate: Pubkey,    // 32 — ephemeral key
    pub valid_until: i64,    // 8  — unix timestamp expiry
    pub bump: u8,            // 1
}

// ---------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------

#[event]
pub struct GameCreated {
    pub player: Pubkey,
    pub game_id: u64,
    pub bet: u64,
    pub player_hand: [u8; 2],
    pub dealer_up_card: u8,
    pub status: GameStatus,
}

#[event]
pub struct CardDealt {
    pub player: Pubkey,
    pub game_id: u64,
    pub card: u8,
    pub to: String,
    pub hand_value: u8,
}

#[event]
pub struct GameResolved {
    pub player: Pubkey,
    pub game_id: u64,
    pub result: String,
    pub player_value: u8,
    pub dealer_value: u8,
    pub payout: u64,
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
    Push,
    AwaitingVrf,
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
    #[msg("Bet is below the minimum")]
    BetTooSmall,
    #[msg("Bet exceeds the maximum")]
    BetTooLarge,
    #[msg("Game has already been settled")]
    AlreadySettled,
    #[msg("Game must be settled before closing")]
    GameNotSettled,
    #[msg("Hand is full")]
    HandFull,
    #[msg("VRF randomness has not been fulfilled yet")]
    VrfNotFulfilled,
    #[msg("House vault does not have enough funds to cover this bet")]
    HouseUnderfunded,
    #[msg("Not the game owner and no valid session")]
    Unauthorized,
    #[msg("Session has expired")]
    SessionExpired,
    #[msg("Session validity exceeds maximum (2 hours)")]
    SessionTooLong,
    #[msg("Escrow balance too low for this bet")]
    InsufficientEscrow,
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/// Validate that the signer is authorized to act on behalf of the player.
/// Either the signer IS the player (direct wallet), or a valid session
/// delegates to the signer.
fn verify_auth(signer: &Pubkey, player: &Pubkey, session: &Option<Account<Session>>) -> Result<()> {
    if signer == player {
        return Ok(()); // Direct owner
    }
    let session = session.as_ref().ok_or(error!(BlackjackError::Unauthorized))?;
    require!(session.authority == *player, BlackjackError::Unauthorized);
    require!(session.delegate == *signer, BlackjackError::Unauthorized);
    let clock = Clock::get()?;
    require!(clock.unix_timestamp < session.valid_until, BlackjackError::SessionExpired);
    Ok(())
}

fn compute_payout(bet: u64, status: GameStatus) -> Result<u64> {
    match status {
        GameStatus::PlayerBlackjack => bet
            .checked_mul(5)
            .and_then(|v| v.checked_div(2))
            .ok_or_else(|| error!(BlackjackError::Overflow)),
        GameStatus::PlayerWon => bet
            .checked_mul(2)
            .ok_or_else(|| error!(BlackjackError::Overflow)),
        GameStatus::Push => Ok(bet),
        GameStatus::DealerWon => Ok(0),
        _ => Err(error!(BlackjackError::GameNotResolved)),
    }
}

fn status_to_string(status: GameStatus) -> String {
    match status {
        GameStatus::PlayerWon => String::from("player_won"),
        GameStatus::PlayerBlackjack => String::from("player_blackjack"),
        GameStatus::DealerWon => String::from("dealer_won"),
        GameStatus::Push => String::from("push"),
        GameStatus::PlayerTurn => String::from("player_turn"),
        GameStatus::DealerTurn => String::from("dealer_turn"),
        GameStatus::AwaitingVrf => String::from("awaiting_vrf"),
    }
}

// ---------------------------------------------------------------------------
// Card helpers
// ---------------------------------------------------------------------------

fn card_points(card: u8) -> u8 {
    let rank = card % 13;
    match rank {
        0 => 11,
        1..=9 => rank + 1,
        10 | 11 | 12 => 10,
        _ => unreachable!(),
    }
}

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

    while total > 21 && aces > 0 {
        total -= 10;
        aces -= 1;
    }

    total
}

pub fn card_name(card: u8) -> (&'static str, &'static str) {
    let rank = card % 13;
    let suit = card / 13;
    let r = match rank {
        0 => "A", 1 => "2", 2 => "3", 3 => "4", 4 => "5",
        5 => "6", 6 => "7", 7 => "8", 8 => "9", 9 => "10",
        10 => "J", 11 => "Q", 12 => "K", _ => "?",
    };
    let s = match suit {
        0 => "Hearts", 1 => "Diamonds", 2 => "Clubs", 3 => "Spades", _ => "?",
    };
    (r, s)
}

// ---------------------------------------------------------------------------
// Deck helpers
// ---------------------------------------------------------------------------

#[cfg(feature = "local-testing")]
fn derive_seed(player: Pubkey, slot: u64, timestamp: u64) -> [u8; 32] {
    let mut buf = [0u8; 32];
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

fn shuffle_deck(seed: [u8; 32]) -> [u8; 52] {
    let mut deck = [0u8; 52];
    for i in 0..52 {
        deck[i] = i as u8;
    }

    let mut state: u64 = u64::from_le_bytes(seed[0..8].try_into().unwrap()) | 1;

    for i in (1..52).rev() {
        state ^= state << 13;
        state ^= state >> 7;
        state ^= state << 17;

        let j = (state % (i as u64 + 1)) as usize;
        deck.swap(i, j);
    }

    deck
}

fn deal_card_to_player(game: &mut GameState) -> Result<()> {
    require!(
        (game.cards_dealt as usize) < 52,
        BlackjackError::DeckExhausted
    );
    require!(
        (game.player_hand_len as usize) < MAX_HAND,
        BlackjackError::HandFull
    );
    let card = game.deck[game.cards_dealt as usize];
    let idx = game.player_hand_len as usize;
    game.player_hand[idx] = card;
    game.player_hand_len += 1;
    game.cards_dealt += 1;
    Ok(())
}

fn deal_card_to_dealer(game: &mut GameState) -> Result<()> {
    require!(
        (game.cards_dealt as usize) < 52,
        BlackjackError::DeckExhausted
    );
    require!(
        (game.dealer_hand_len as usize) < MAX_HAND,
        BlackjackError::HandFull
    );
    let card = game.deck[game.cards_dealt as usize];
    let idx = game.dealer_hand_len as usize;
    game.dealer_hand[idx] = card;
    game.dealer_hand_len += 1;
    game.cards_dealt += 1;
    Ok(())
}

fn resolve_dealer_turn(game: &mut GameState) -> Result<()> {
    loop {
        let dv = hand_value(&game.dealer_hand, game.dealer_hand_len);
        if dv >= 17 {
            break;
        }
        deal_card_to_dealer(game)?;
    }

    let pv = hand_value(&game.player_hand, game.player_hand_len);
    let dv = hand_value(&game.dealer_hand, game.dealer_hand_len);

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
        assert_eq!(card_points(0), 11);
        assert_eq!(card_points(1), 2);
        assert_eq!(card_points(9), 10);
        assert_eq!(card_points(10), 10);
        assert_eq!(card_points(12), 10);
        assert_eq!(card_points(13), 11);
    }

    #[test]
    fn test_hand_value_simple() {
        let mut hand = [0u8; MAX_HAND];
        hand[0] = 9;
        hand[1] = 12;
        assert_eq!(hand_value(&hand, 2), 20);
    }

    #[test]
    fn test_hand_value_soft_ace() {
        let mut hand = [0u8; MAX_HAND];
        hand[0] = 0;
        hand[1] = 5;
        assert_eq!(hand_value(&hand, 2), 17);
    }

    #[test]
    fn test_hand_value_bust_ace_downgrades() {
        let mut hand = [0u8; MAX_HAND];
        hand[0] = 0;
        hand[1] = 9;
        hand[2] = 8;
        assert_eq!(hand_value(&hand, 3), 20);
    }

    #[test]
    fn test_blackjack() {
        let mut hand = [0u8; MAX_HAND];
        hand[0] = 0;
        hand[1] = 10;
        assert_eq!(hand_value(&hand, 2), 21);
    }

    #[test]
    fn test_shuffle_produces_valid_deck() {
        let seed = [42u8; 32];
        let deck = shuffle_deck(seed);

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

    #[test]
    fn test_compute_payout() {
        assert_eq!(compute_payout(1000, GameStatus::PlayerBlackjack).unwrap(), 2500);
        assert_eq!(compute_payout(1000, GameStatus::PlayerWon).unwrap(), 2000);
        assert_eq!(compute_payout(1000, GameStatus::Push).unwrap(), 1000);
        assert_eq!(compute_payout(1000, GameStatus::DealerWon).unwrap(), 0);
    }
}
