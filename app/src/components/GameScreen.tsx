import { useState, useEffect, useRef, useCallback } from "react";
import { useWallet } from "@solana/wallet-adapter-react";
import { useConnection } from "@solana/wallet-adapter-react";
import { LAMPORTS_PER_SOL, SystemProgram, Transaction } from "@solana/web3.js";
import { useBlackjack, type GameState, type SessionInfo } from "../hooks/useBlackjack";
import { useHouseConfig } from "../hooks/useHouseConfig";
import { useGameHistory, type GameHistoryEntry } from "../hooks/useGameHistory";
import { useSession } from "../hooks/useSession";
import { useEscrow } from "../hooks/useEscrow";
import { usePalette } from "../hooks/usePalette";
import { useAudio } from "../hooks/useAudio";
import { cardName, handValue } from "../lib/cardUtils";
import { explorerTxUrl } from "../lib/explorer";
import { WalletMultiButton } from "@solana/wallet-adapter-react-ui";

type Screen = "title" | "bet" | "playing" | "result" | "history";

export function GameScreen() {
  const wallet = useWallet();
  const { publicKey, connected } = wallet;
  const { connection } = useConnection();
  const [screen, setScreen] = useState<Screen>("title");
  const [balance, setBalance] = useState<number>(0);
  const [message, setMessage] = useState("");
  const [transitioning, setTransitioning] = useState(false);
  const [dealerRevealed, setDealerRevealed] = useState(false);
  const [chipTossing, setChipTossing] = useState(false);
  const [shaking, setShaking] = useState(false);
  const [selectedBetIdx, setSelectedBetIdx] = useState(0);
  const [depositAmount, setDepositAmount] = useState("");
  const [showDeposit, setShowDeposit] = useState(false);
  const [showNumpad, setShowNumpad] = useState(false);
  const [showTip, setShowTip] = useState(false);
  const [showTipNumpad, setShowTipNumpad] = useState(false);
  const [tipAmount, setTipAmount] = useState("");
  const [numpadIdx, setNumpadIdx] = useState(0);

  const {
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
    isLoading,
    error,
    statusKey,
    isResolved,
  } = useBlackjack();

  const { ensureHouseConfig, houseVaultBalance, refreshHouseBalance, tipHouse } = useHouseConfig();
  const { history, stats, addResult } = useGameHistory();
  const { palette, cyclePalette } = usePalette();
  const { isMuted, toggleMute, play } = useAudio();
  const {
    sessionKeypair,
    sessionPda,
    hasActiveSession,
    clearSession,
    buildCreateSessionIx,
    finalizeSession,
  } = useSession();
  const {
    escrowBalance,
    depositEscrow,
    withdrawEscrow,
    refreshEscrowBalance,
  } = useEscrow();

  const houseConfigChecked = useRef(false);
  const prevConnected = useRef(connected);

  const sessionInfo: SessionInfo | undefined =
    hasActiveSession && sessionKeypair && sessionPda
      ? { keypair: sessionKeypair, pda: sessionPda }
      : undefined;

  const changeScreen = useCallback((next: Screen) => {
    setTransitioning(true);
    setTimeout(() => {
      setScreen(next);
      setTransitioning(false);
    }, 200);
  }, []);

  // Handle wallet disconnect
  useEffect(() => {
    if (prevConnected.current && !connected) {
      resetState();
      clearSession();
      setScreen("title");
      setBalance(0);
      setMessage("");
      houseConfigChecked.current = false;
    }
    prevConnected.current = connected;
  }, [connected, resetState, clearSession]);

  const refreshBalance = async () => {
    if (publicKey) {
      try {
        const bal = await connection.getBalance(publicKey);
        setBalance(bal / LAMPORTS_PER_SOL);
      } catch {
        // keep previous balance
      }
    }
  };

  const handleConnect = async () => {
    setMessage("Setting up...");
    if (!houseConfigChecked.current) {
      const ok = await ensureHouseConfig();
      if (!ok) {
        setMessage("House config not found.");
        return;
      }
      houseConfigChecked.current = true;
    }
    await refreshBalance();
    await refreshEscrowBalance();
    await refreshHouseBalance();

    setMessage("Checking for open games...");
    const recovered = await recoverGame();
    if (recovered) {
      const sk = Object.keys(recovered.status)[0];
      const resolved =
        sk === "playerWon" ||
        sk === "playerBlackjack" ||
        sk === "dealerWon" ||
        sk === "push";
      setMessage("");
      changeScreen(resolved ? "result" : "playing");
      return;
    }

    setMessage("");
    changeScreen("bet");
  };

  const handleDeposit = async (amtOverride?: number) => {
    const amt = amtOverride ?? parseFloat(depositAmount);
    if (isNaN(amt) || amt <= 0) {
      setMessage("Enter a valid amount");
      setTimeout(() => setMessage(""), 2000);
      return;
    }
    if (amt > balance) {
      setMessage("Insufficient wallet balance");
      setTimeout(() => setMessage(""), 2000);
      return;
    }
    setMessage("Depositing...");
    try {
      await depositEscrow(amt);
      await refreshBalance();
      setMessage("");
      setShowDeposit(false);
      setDepositAmount("");
    } catch (e: unknown) {
      setMessage(e instanceof Error ? e.message : "Deposit failed");
      setTimeout(() => setMessage(""), 3000);
    }
  };

  const handleWithdraw = async () => {
    if (escrowBalance <= 0) {
      setMessage("Nothing to withdraw");
      setTimeout(() => setMessage(""), 2000);
      return;
    }
    setMessage("Withdrawing...");
    try {
      await withdrawEscrow(escrowBalance);
      await refreshBalance();
      setMessage("");
    } catch (e: unknown) {
      setMessage(e instanceof Error ? e.message : "Withdraw failed");
      setTimeout(() => setMessage(""), 3000);
    }
  };

  const handleTip = async (amountSol: number) => {
    if (amountSol > balance) {
      setMessage("Insufficient wallet balance");
      setTimeout(() => setMessage(""), 2000);
      return;
    }
    setMessage("Tipping...");
    try {
      await tipHouse(amountSol);
      await refreshBalance();
      setShowTip(false);
      setShowTipNumpad(false);
      setTipAmount("");
      setMessage("Thanks for the tip!");
      setTimeout(() => setMessage(""), 2000);
    } catch (e: unknown) {
      setMessage(e instanceof Error ? e.message : "Tip failed");
      setTimeout(() => setMessage(""), 3000);
    }
  };

  const onDepositInput = (char: string) => {
    setDepositAmount((prev) => {
      if (char === "." && prev.includes(".")) return prev;
      if (prev.length >= 9) return prev;
      return prev + char;
    });
  };

  const onDepositBackspace = () => {
    setDepositAmount((prev) => prev.slice(0, -1));
  };

  const onTipInput = (char: string) => {
    setTipAmount((prev) => {
      if (char === "." && prev.includes(".")) return prev;
      if (prev.length >= 9) return prev;
      return prev + char;
    });
  };

  const onTipBackspace = () => {
    setTipAmount((prev) => prev.slice(0, -1));
  };

  const handleBet = async (betSol: number) => {
    // Check escrow balance for the bet
    if (escrowBalance < betSol) {
      // Need to deposit first — this will trigger a wallet popup
      const needed = Math.max(betSol * 5, 0.1); // Deposit enough for several games
      const available = Math.min(needed, balance - 0.01); // Leave 0.01 for fees
      if (available <= 0) {
        setMessage("Insufficient balance");
        setTimeout(() => setMessage(""), 2000);
        return;
      }
      setMessage("Depositing to escrow...");
      try {
        await depositEscrow(available);
        await refreshBalance();
      } catch (e: unknown) {
        setMessage(e instanceof Error ? e.message : "Deposit failed");
        setTimeout(() => setMessage(""), 3000);
        return;
      }
    }

    const betLamports = Math.floor(betSol * LAMPORTS_PER_SOL);

    // Bundle session creation + funding + game creation into 1 wallet popup
    if (!hasActiveSession && publicKey) {
      setMessage("Starting game...");
      try {
        // Build all 3 instructions
        const sessionBuild = await buildCreateSessionIx(120);
        const fundIx = SystemProgram.transfer({
          fromPubkey: publicKey,
          toPubkey: sessionBuild.ephemeralKeypair.publicKey,
          lamports: 0.05 * LAMPORTS_PER_SOL,
        });
        const gameBuild = await buildCreateGameIx(
          betLamports,
          sessionBuild.ephemeralKeypair.publicKey,
          sessionBuild.sessionPda
        );

        // Assemble single transaction
        const tx = new Transaction()
          .add(sessionBuild.ix)
          .add(fundIx)
          .add(gameBuild.ix);
        tx.feePayer = publicKey;
        tx.recentBlockhash = (await connection.getLatestBlockhash()).blockhash;
        tx.partialSign(sessionBuild.ephemeralKeypair);

        setChipTossing(true);
        play("chipToss");
        const sig = await wallet.sendTransaction(tx, connection); // 1 popup
        await connection.confirmTransaction(sig, "confirmed");
        setChipTossing(false);

        // Commit state after confirmation
        finalizeSession(sessionBuild.ephemeralKeypair, sessionBuild.sessionPda);
        await finalizeCreateGame(gameBuild.gameId, gameBuild.gamePda);
        await refreshBalance();
        setMessage("");
        play("cardDeal");
        changeScreen("playing");
        return;
      } catch (e: unknown) {
        setChipTossing(false);
        // Fall through to wallet-signed createGame path
        console.warn("Bundled tx failed, falling back:", e);
        const msg = e instanceof Error ? e.message : String(e);
        if (msg.includes("User rejected") || msg.includes("cancelled")) {
          setMessage("Transaction cancelled");
          setTimeout(() => setMessage(""), 2000);
          return;
        }
      }
    }

    // Existing path: session already active (0 popups) or fallback
    setChipTossing(true);
    play("chipToss");
    setTimeout(async () => {
      setChipTossing(false);
      setMessage("Shuffling...");
      try {
        await createGame(betLamports, sessionInfo);
        setMessage("");
        play("cardDeal");
        changeScreen("playing");
      } catch (e: unknown) {
        setMessage(e instanceof Error ? e.message : "Transaction failed");
        setTimeout(() => setMessage(""), 3000);
      }
    }, 400);
  };

  const handleHit = async () => {
    setMessage("Dealing...");
    try {
      await hit(sessionInfo);
      play("hit");
      setMessage("");
    } catch (e: unknown) {
      setMessage(e instanceof Error ? e.message : "Transaction failed");
      setTimeout(() => setMessage(""), 3000);
    }
  };

  const handleStand = async () => {
    setMessage("Dealer's turn...");
    try {
      await stand(sessionInfo);
      play("stand");
      setMessage("");
      changeScreen("result");
    } catch (e: unknown) {
      setMessage(e instanceof Error ? e.message : "Transaction failed");
      setTimeout(() => setMessage(""), 3000);
    }
  };

  const handleDouble = async () => {
    setMessage("Doubling down...");
    try {
      await doubleDown(sessionInfo);
      play("hit");
      setMessage("");
      changeScreen("result");
    } catch (e: unknown) {
      setMessage(e instanceof Error ? e.message : "Transaction failed");
      setTimeout(() => setMessage(""), 3000);
    }
  };

  const handleSettleAndClose = async () => {
    setMessage("Settling...");
    try {
      const txSig = await settle();

      // Record history after settling with tx signature
      if (gameState && statusKey) {
        const betSol = gameState.bet.toNumber() / LAMPORTS_PER_SOL;
        const resultMap: Record<string, "win" | "loss" | "push" | "blackjack"> = {
          playerWon: "win",
          playerBlackjack: "blackjack",
          dealerWon: "loss",
          push: "push",
        };
        const payoutMap: Record<string, number> = {
          playerWon: betSol * 2,
          playerBlackjack: betSol * 2.5,
          dealerWon: 0,
          push: betSol,
        };
        addResult(
          resultMap[statusKey] || "loss",
          betSol,
          payoutMap[statusKey] || 0,
          txSig
        );
      }

      await closeGame(sessionInfo);
      await refreshBalance();
      await refreshEscrowBalance();
      setMessage("");
      changeScreen("bet");
    } catch (e: unknown) {
      setMessage(e instanceof Error ? e.message : "Transaction failed");
      setTimeout(() => setMessage(""), 3000);
    }
  };

  const handleReplay = async () => {
    // Record history before replaying (same logic as settle)
    if (gameState && statusKey) {
      const betSol = gameState.bet.toNumber() / LAMPORTS_PER_SOL;
      const resultMap: Record<string, "win" | "loss" | "push" | "blackjack"> = {
        playerWon: "win",
        playerBlackjack: "blackjack",
        dealerWon: "loss",
        push: "push",
      };
      const payoutMap: Record<string, number> = {
        playerWon: betSol * 2,
        playerBlackjack: betSol * 2.5,
        dealerWon: 0,
        push: betSol,
      };
      setMessage("Replaying...");
      try {
        const txSig = await replay(sessionInfo);
        addResult(
          resultMap[statusKey] || "loss",
          betSol,
          payoutMap[statusKey] || 0,
          txSig
        );
        await refreshBalance();
        await refreshEscrowBalance();
        setDealerRevealed(false);
        setMessage("");
        changeScreen("playing");
      } catch (e: unknown) {
        setMessage(e instanceof Error ? e.message : "Replay failed");
        setTimeout(() => setMessage(""), 3000);
      }
    }
  };

  // Auto-resolve on bust/blackjack
  useEffect(() => {
    if (screen === "playing" && isResolved) {
      changeScreen("result");
    }
  }, [screen, isResolved, changeScreen]);

  // Screen shake on bust/loss and blackjack + result sounds
  useEffect(() => {
    if (screen === "result") {
      const soundDelay = setTimeout(() => {
        if (statusKey === "dealerWon") play("bust");
        else if (statusKey === "playerBlackjack") play("blackjack");
        else if (statusKey === "playerWon") play("win");
        else if (statusKey === "push") play("push");
      }, 450);

      if (statusKey === "dealerWon" || statusKey === "playerBlackjack") {
        const delay = setTimeout(() => {
          setShaking(true);
          const end = setTimeout(() => setShaking(false), 350);
          return () => clearTimeout(end);
        }, 250);
        return () => { clearTimeout(delay); clearTimeout(soundDelay); };
      }
      return () => clearTimeout(soundDelay);
    }
  }, [screen, statusKey, play]);

  const NUMPAD_CHARS = ["1","2","3","4","5","6","7","8","9",".","0","←"];

  function moveNumpad(idx: number, dir: "up"|"down"|"left"|"right"): number {
    if (idx <= 11) {
      const row = Math.floor(idx / 3);
      const col = idx % 3;
      switch (dir) {
        case "left":  return col > 0 ? idx - 1 : idx;
        case "right": return col < 2 ? idx + 1 : idx;
        case "up":    return row > 0 ? idx - 3 : idx;
        case "down":  return row < 3 ? idx + 3 : (col <= 1 ? 12 : 13);
      }
    } else {
      switch (dir) {
        case "left":  return 12;
        case "right": return 13;
        case "up":    return idx === 12 ? 9 : 11;
        case "down":  return idx;
      }
    }
    return idx;
  }

  // Keyboard shortcuts
  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (isLoading || transitioning) return;
      const key = e.key.toLowerCase();

      if (screen === "playing" && !message) {
        if (key === "h") handleHit();
        else if (key === "s") handleStand();
        else if (key === "d" && gameState?.playerHandLen === 2) handleDouble();
      } else if (screen === "result" && dealerRevealed && !message) {
        if (key === "enter") handleSettleAndClose();
        else if (key === "r") handleReplay();
      } else if (screen === "bet" && !message && showDeposit && showNumpad) {
        if (e.key === "ArrowUp")    { e.preventDefault(); setNumpadIdx(i => moveNumpad(i, "up")); return; }
        if (e.key === "ArrowDown")  { e.preventDefault(); setNumpadIdx(i => moveNumpad(i, "down")); return; }
        if (e.key === "ArrowLeft")  { e.preventDefault(); setNumpadIdx(i => moveNumpad(i, "left")); return; }
        if (e.key === "ArrowRight") { e.preventDefault(); setNumpadIdx(i => moveNumpad(i, "right")); return; }
        if (e.key >= "0" && e.key <= "9") onDepositInput(e.key);
        else if (e.key === ".") onDepositInput(".");
        else if (e.key === "Backspace") onDepositBackspace();
        else if (e.key === "Escape") { setShowDeposit(false); setShowNumpad(false); setDepositAmount(""); }
        else if (e.key === "Enter") {
          if (numpadIdx <= 10) {
            onDepositInput(NUMPAD_CHARS[numpadIdx]);
          } else if (numpadIdx === 11) {
            onDepositBackspace();
          } else if (numpadIdx === 12) {
            setShowDeposit(false); setShowNumpad(false); setDepositAmount("");
          } else if (numpadIdx === 13) {
            const amt = parseFloat(depositAmount);
            if (!isNaN(amt) && amt > 0 && amt <= balance) handleDeposit(amt);
          }
        }
      } else if (screen === "bet" && !message && showDeposit && !showNumpad) {
        if (e.key === "Escape") { setShowDeposit(false); setDepositAmount(""); }
      } else if (screen === "bet" && !message && showTip && showTipNumpad) {
        if (e.key === "ArrowUp")    { e.preventDefault(); setNumpadIdx(i => moveNumpad(i, "up")); return; }
        if (e.key === "ArrowDown")  { e.preventDefault(); setNumpadIdx(i => moveNumpad(i, "down")); return; }
        if (e.key === "ArrowLeft")  { e.preventDefault(); setNumpadIdx(i => moveNumpad(i, "left")); return; }
        if (e.key === "ArrowRight") { e.preventDefault(); setNumpadIdx(i => moveNumpad(i, "right")); return; }
        if (e.key >= "0" && e.key <= "9") onTipInput(e.key);
        else if (e.key === ".") onTipInput(".");
        else if (e.key === "Backspace") onTipBackspace();
        else if (e.key === "Escape") { setShowTip(false); setShowTipNumpad(false); setTipAmount(""); }
        else if (e.key === "Enter") {
          if (numpadIdx <= 10) {
            onTipInput(NUMPAD_CHARS[numpadIdx]);
          } else if (numpadIdx === 11) {
            onTipBackspace();
          } else if (numpadIdx === 12) {
            setShowTip(false); setShowTipNumpad(false); setTipAmount("");
          } else if (numpadIdx === 13) {
            const amt = parseFloat(tipAmount);
            if (!isNaN(amt) && amt > 0 && amt <= balance) handleTip(amt);
          }
        }
      } else if (screen === "bet" && !message && showTip && !showTipNumpad) {
        if (e.key === "Escape") { setShowTip(false); setTipAmount(""); }
      } else if (screen === "bet" && !message && !showDeposit && !showTip) {
        const bets = [0.01, 0.05, 0.1, 0.5, 1];
        const idx = parseInt(key) - 1;
        if (idx >= 0 && idx < bets.length && bets[idx] <= Math.max(escrowBalance, balance)) {
          handleBet(bets[idx]);
        }
      } else if (screen === "title" && connected && !message) {
        if (key === "enter") handleConnect();
      }
    };

    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  });

  return (
    <div className="retro-screen">
      <div className={`retro-screen-content ${transitioning ? "retro-fade-out" : "retro-fade-in"} ${shaking ? "retro-shake" : ""}`}>
        {screen === "title" && (
          <TitleScreen
            connected={!!publicKey}
            onPlay={handleConnect}
            onHistory={() => changeScreen("history")}
            isLoading={isLoading}
            message={message}
            palette={palette}
            onCyclePalette={cyclePalette}
            hasHistory={history.length > 0}
            isMuted={isMuted}
            onToggleMute={toggleMute}
          />
        )}

        {screen === "bet" && (
          <BetScreen
            balance={balance}
            escrowBalance={escrowBalance}
            houseVaultBalance={houseVaultBalance}
            onBet={handleBet}
            onDeposit={() => setShowDeposit(true)}
            onWithdraw={handleWithdraw}
            onTipOpen={() => setShowTip(true)}
            onTip={handleTip}
            onTipCancel={() => { setShowTip(false); setShowTipNumpad(false); setTipAmount(""); }}
            showTipNumpad={showTipNumpad}
            onShowTipNumpad={() => { setShowTipNumpad(true); setNumpadIdx(0); }}
            tipAmount={tipAmount}
            onTipInput={onTipInput}
            onTipBackspace={onTipBackspace}
            isLoading={isLoading}
            message={message}
            stats={stats}
            palette={palette}
            onCyclePalette={cyclePalette}
            chipTossing={chipTossing}
            selectedBetIdx={selectedBetIdx}
            showDeposit={showDeposit}
            showNumpad={showNumpad}
            onShowNumpad={() => { setShowNumpad(true); setNumpadIdx(0); }}
            showTip={showTip}
            depositAmount={depositAmount}
            onDepositInput={onDepositInput}
            onDepositBackspace={onDepositBackspace}
            onDepositConfirm={(amt?: number) => handleDeposit(amt)}
            onDepositCancel={() => { setShowDeposit(false); setShowNumpad(false); setDepositAmount(""); }}
            numpadIdx={numpadIdx}
            setNumpadIdx={setNumpadIdx}
            isMuted={isMuted}
            onToggleMute={toggleMute}
          />
        )}

        {screen === "playing" && gameState && (
          <PlayingScreen
            gameState={gameState}
            onHit={handleHit}
            onStand={handleStand}
            onDouble={handleDouble}
            isLoading={isLoading}
            message={message}
            escrowBalance={escrowBalance}
            isMuted={isMuted}
            onToggleMute={toggleMute}
          />
        )}

        {screen === "result" && gameState && (
          <ResultScreen
            gameState={gameState}
            statusKey={statusKey!}
            onContinue={handleSettleAndClose}
            onReplay={handleReplay}
            isLoading={isLoading}
            message={message}
            dealerRevealed={dealerRevealed}
            setDealerRevealed={setDealerRevealed}
            isMuted={isMuted}
            onToggleMute={toggleMute}
          />
        )}

        {screen === "history" && (
          <HistoryScreen
            history={history}
            stats={stats}
            onBack={() => changeScreen("title")}
          />
        )}
      </div>

      <DpadOverlay
        screen={screen}
        disabled={isLoading || transitioning || !!message}
        actions={(() => {
          const maxBettable = Math.max(escrowBalance, balance);
          const bets = [0.01, 0.05, 0.1, 0.5, 1].filter(b => b <= maxBettable);
          switch (screen) {
            case "title":
              return { onA: connected ? handleConnect : undefined };
            case "bet":
              if (showDeposit && showNumpad) {
                return {
                  onUp: () => setNumpadIdx(i => moveNumpad(i, "up")),
                  onDown: () => setNumpadIdx(i => moveNumpad(i, "down")),
                  onLeft: () => setNumpadIdx(i => moveNumpad(i, "left")),
                  onRight: () => setNumpadIdx(i => moveNumpad(i, "right")),
                  onA: () => {
                    if (numpadIdx <= 10) onDepositInput(NUMPAD_CHARS[numpadIdx]);
                    else if (numpadIdx === 11) onDepositBackspace();
                    else if (numpadIdx === 12) { setShowDeposit(false); setShowNumpad(false); setDepositAmount(""); }
                    else if (numpadIdx === 13) {
                      const amt = parseFloat(depositAmount);
                      if (!isNaN(amt) && amt > 0 && amt <= balance) handleDeposit(amt);
                    }
                  },
                  onB: () => { setShowDeposit(false); setShowNumpad(false); setDepositAmount(""); },
                };
              }
              if (showTip && showTipNumpad) {
                return {
                  onUp: () => setNumpadIdx(i => moveNumpad(i, "up")),
                  onDown: () => setNumpadIdx(i => moveNumpad(i, "down")),
                  onLeft: () => setNumpadIdx(i => moveNumpad(i, "left")),
                  onRight: () => setNumpadIdx(i => moveNumpad(i, "right")),
                  onA: () => {
                    if (numpadIdx <= 10) onTipInput(NUMPAD_CHARS[numpadIdx]);
                    else if (numpadIdx === 11) onTipBackspace();
                    else if (numpadIdx === 12) { setShowTip(false); setShowTipNumpad(false); setTipAmount(""); }
                    else if (numpadIdx === 13) {
                      const amt = parseFloat(tipAmount);
                      if (!isNaN(amt) && amt > 0 && amt <= balance) handleTip(amt);
                    }
                  },
                  onB: () => { setShowTip(false); setShowTipNumpad(false); setTipAmount(""); },
                };
              }
              return {
                onA: bets.length > 0 && !showDeposit && !showTip ? () => handleBet(bets[selectedBetIdx] || bets[0]) : undefined,
                onUp: () => setSelectedBetIdx(i => Math.max(0, i - 1)),
                onDown: () => setSelectedBetIdx(i => Math.min(bets.length - 1, i + 1)),
              };
            case "playing":
              return {
                onA: handleHit,
                onB: handleStand,
                onUp: gameState?.playerHandLen === 2 ? handleDouble : undefined,
              };
            case "result":
              return {
                onA: dealerRevealed ? handleSettleAndClose : undefined,
                onB: dealerRevealed ? handleReplay : undefined,
              };
            case "history":
              return { onB: () => changeScreen("title") };
            default:
              return {};
          }
        })()}
      />

      {error && screen !== "title" && (
        <div className="retro-error">{error}</div>
      )}
    </div>
  );
}

function ThinkingDots() {
  return (
    <span className="retro-thinking-dots">
      <span>.</span>
      <span>.</span>
      <span>.</span>
    </span>
  );
}

function TitleScreen({
  connected,
  onPlay,
  onHistory,
  isLoading,
  message,
  palette,
  onCyclePalette,
  hasHistory,
  isMuted,
  onToggleMute,
}: {
  connected: boolean;
  onPlay: () => void;
  onHistory: () => void;
  isLoading: boolean;
  message: string;
  palette: string;
  onCyclePalette: () => void;
  hasHistory: boolean;
  isMuted: boolean;
  onToggleMute: () => void;
}) {
  return (
    <div className="retro-frame">
      <div className="retro-title">SOLANA</div>
      <div className="retro-title">BLACKJACK</div>
      <div className="retro-suits">&spades; &hearts; &clubs; &diams;</div>
      <div className="retro-menu">
        {!connected ? (
          <div className="retro-wallet-btn">
            <WalletMultiButton />
          </div>
        ) : message ? (
          <div className="retro-dialogue">{message}</div>
        ) : (
          <>
            <button
              className="retro-btn retro-btn-primary"
              onClick={onPlay}
              disabled={isLoading}
            >
              ► PLAY
            </button>
            <span className="retro-keyhints">ENTER</span>
            {hasHistory && (
              <>
                <button
                  className="retro-btn"
                  onClick={onHistory}
                  disabled={isLoading}
                >
                  ► HISTORY
                </button>
              </>
            )}
          </>
        )}
      </div>
      <div className="retro-bottom-controls">
        <button className="retro-btn retro-btn-small" onClick={onCyclePalette}>
          THEME: {palette.toUpperCase()}
        </button>
        <button className="retro-btn retro-btn-small" onClick={onToggleMute}>
          ♪ {isMuted ? "OFF" : "ON"}
        </button>
      </div>
    </div>
  );
}

function BetScreen({
  balance,
  escrowBalance,
  houseVaultBalance,
  onBet,
  onDeposit,
  onWithdraw,
  onTipOpen,
  onTip,
  onTipCancel,
  showTipNumpad,
  onShowTipNumpad,
  tipAmount,
  onTipInput,
  onTipBackspace,
  isLoading,
  message,
  stats,
  palette,
  onCyclePalette,
  chipTossing,
  selectedBetIdx,
  showDeposit,
  showNumpad,
  onShowNumpad,
  showTip,
  depositAmount,
  onDepositInput,
  onDepositBackspace,
  onDepositConfirm,
  onDepositCancel,
  numpadIdx,
  setNumpadIdx,
  isMuted,
  onToggleMute,
}: {
  balance: number;
  escrowBalance: number;
  houseVaultBalance: number;
  onBet: (sol: number) => void;
  onDeposit: () => void;
  onWithdraw: () => void;
  onTipOpen: () => void;
  onTip: (sol: number) => void;
  onTipCancel: () => void;
  showTipNumpad: boolean;
  onShowTipNumpad: () => void;
  tipAmount: string;
  onTipInput: (char: string) => void;
  onTipBackspace: () => void;
  isLoading: boolean;
  message: string;
  stats: { totalGames: number; wins: number; losses: number; blackjacks: number; netSol: number };
  palette: string;
  onCyclePalette: () => void;
  chipTossing: boolean;
  selectedBetIdx: number;
  showDeposit: boolean;
  showNumpad: boolean;
  onShowNumpad: () => void;
  showTip: boolean;
  depositAmount: string;
  onDepositInput: (char: string) => void;
  onDepositBackspace: () => void;
  onDepositConfirm: (amt?: number) => void;
  onDepositCancel: () => void;
  numpadIdx: number;
  setNumpadIdx: React.Dispatch<React.SetStateAction<number>>;
  isMuted: boolean;
  onToggleMute: () => void;
}) {
  const bets = [0.01, 0.05, 0.1, 0.5, 1];
  const maxBettable = Math.max(escrowBalance, balance);
  const parsedDeposit = parseFloat(depositAmount);
  const depositValid = !isNaN(parsedDeposit) && parsedDeposit > 0 && parsedDeposit <= balance;
  const parsedTip = parseFloat(tipAmount);
  const tipValid = !isNaN(parsedTip) && parsedTip > 0 && parsedTip <= balance;

  return (
    <div className="retro-frame">
      <div className="retro-balance">
        Escrow: {escrowBalance.toFixed(4)} SOL
      </div>
      <div className="retro-balance" style={{ fontSize: "8px", opacity: 0.7 }}>
        Wallet: {balance.toFixed(4)} SOL
      </div>
      <div className="retro-balance" style={{ fontSize: "8px", opacity: 0.5 }}>
        House: {houseVaultBalance.toFixed(4)} SOL
      </div>
      {stats.totalGames > 0 && (
        <div className="retro-stats">
          W:{stats.wins + stats.blackjacks} L:{stats.losses} |{" "}
          {stats.netSol >= 0 ? "+" : ""}
          {stats.netSol.toFixed(4)} SOL
        </div>
      )}

      <div className="retro-betting-area">
      {showTip && !showTipNumpad ? (
        <div className="retro-deposit-form">
          <div className="retro-subtitle">Tip the house:</div>
          <div className="retro-bet-grid">
            {[0.01, 0.05, 0.1, 0.5].map((amt) => (
              <button
                key={amt}
                className="retro-btn"
                disabled={isLoading || amt > balance}
                onClick={() => onTip(amt)}
              >
                {amt} SOL
              </button>
            ))}
          </div>
          <div className="retro-actions">
            <button className="retro-btn" onClick={onTipCancel} disabled={isLoading}>
              CANCEL
            </button>
            <button className="retro-btn" onClick={onShowTipNumpad} disabled={isLoading}>
              MORE
            </button>
          </div>
        </div>
      ) : showTip && showTipNumpad ? (
        <div className="retro-deposit-form">
          <div className="retro-subtitle">Tip the house:</div>
          <div className="retro-deposit-display">
            {tipAmount || "0"} SOL
          </div>
          <div className="retro-numpad">
            {["1","2","3","4","5","6","7","8","9",".","0"].map((char, i) => (
              <button
                key={char}
                className={`retro-btn ${numpadIdx === i ? "retro-btn-selected" : ""}`}
                disabled={isLoading}
                onClick={() => { onTipInput(char); setNumpadIdx(i); }}
              >
                {char}
              </button>
            ))}
            <button
              className={`retro-btn ${numpadIdx === 11 ? "retro-btn-selected" : ""}`}
              disabled={isLoading}
              onClick={() => { onTipBackspace(); setNumpadIdx(11); }}
            >
              &larr;
            </button>
          </div>
          <div className="retro-actions">
            <button
              className={`retro-btn ${numpadIdx === 12 ? "retro-btn-selected" : ""}`}
              onClick={onTipCancel}
              disabled={isLoading}
            >
              CANCEL
            </button>
            <button
              className={`retro-btn retro-btn-primary ${numpadIdx === 13 ? "retro-btn-selected" : ""}`}
              disabled={isLoading || !tipValid}
              onClick={() => onTip(parseFloat(tipAmount))}
            >
              TIP
            </button>
          </div>
        </div>
      ) : showDeposit && !showNumpad ? (
        <div className="retro-deposit-form">
          <div className="retro-subtitle">Deposit SOL:</div>
          <div className="retro-bet-grid">
            {[0.1, 0.5, 1, 5].map((amt) => (
              <button
                key={amt}
                className="retro-btn"
                disabled={isLoading || amt > balance}
                onClick={() => onDepositConfirm(amt)}
              >
                {amt}
              </button>
            ))}
          </div>
          <div className="retro-actions">
            <button className="retro-btn" onClick={onDepositCancel} disabled={isLoading}>
              CANCEL
            </button>
            <button className="retro-btn" onClick={onShowNumpad} disabled={isLoading}>
              MORE
            </button>
          </div>
        </div>
      ) : showDeposit && showNumpad ? (
        <div className="retro-deposit-form">
          <div className="retro-subtitle">Deposit SOL:</div>
          <div className="retro-deposit-display">
            {depositAmount || "0"} SOL
          </div>
          <div className="retro-numpad">
            {["1","2","3","4","5","6","7","8","9",".","0"].map((char, i) => (
              <button
                key={char}
                className={`retro-btn ${numpadIdx === i ? "retro-btn-selected" : ""}`}
                disabled={isLoading}
                onClick={() => { onDepositInput(char); setNumpadIdx(i); }}
              >
                {char}
              </button>
            ))}
            <button
              className={`retro-btn ${numpadIdx === 11 ? "retro-btn-selected" : ""}`}
              disabled={isLoading}
              onClick={() => { onDepositBackspace(); setNumpadIdx(11); }}
            >
              &larr;
            </button>
          </div>
          <div className="retro-actions">
            <button
              className={`retro-btn ${numpadIdx === 12 ? "retro-btn-selected" : ""}`}
              onClick={onDepositCancel}
              disabled={isLoading}
            >
              CANCEL
            </button>
            <button
              className={`retro-btn retro-btn-primary ${numpadIdx === 13 ? "retro-btn-selected" : ""}`}
              disabled={isLoading || !depositValid}
              onClick={() => onDepositConfirm()}
            >
              DEPOSIT
            </button>
          </div>
        </div>
      ) : (
        <div className="retro-deposit-form">
          <div className="retro-subtitle">Place your bet:</div>
          <div className="retro-bet-grid">
            {bets.map((b, i) => {
              const affordableBets = bets.filter(x => x <= maxBettable);
              const affordableIdx = affordableBets.indexOf(b);
              return (
              <button
                key={b}
                className={`retro-btn ${affordableIdx === selectedBetIdx ? "retro-btn-selected" : ""}`}
                disabled={isLoading || chipTossing || b > maxBettable}
                onClick={() => onBet(b)}
              >
                {b} SOL
                <span className="retro-keyhints">{i + 1}</span>
              </button>
              );
            })}
            {chipTossing && <span className="retro-chip-toss">●</span>}
          </div>
          <div className="retro-actions">
            <button className="retro-btn retro-btn-small" onClick={onDeposit} disabled={isLoading}>
              DEPOSIT
            </button>
            {escrowBalance > 0 && (
              <button className="retro-btn retro-btn-small" onClick={onWithdraw} disabled={isLoading}>
                WITHDRAW
              </button>
            )}
            <button className="retro-btn retro-btn-small" onClick={onTipOpen} disabled={isLoading}>
              TIP
            </button>
          </div>
        </div>
      )}
      </div>
      {message && <div className="retro-dialogue">{message}</div>}
      <div className="retro-bottom-controls">
        <button className="retro-btn retro-btn-small" onClick={onCyclePalette}>
          THEME: {palette.toUpperCase()}
        </button>
        <button className="retro-btn retro-btn-small" onClick={onToggleMute}>
          ♪ {isMuted ? "OFF" : "ON"}
        </button>
      </div>
    </div>
  );
}

function PlayingScreen({
  gameState,
  onHit,
  onStand,
  onDouble,
  isLoading,
  message,
  escrowBalance,
  isMuted,
  onToggleMute,
}: {
  gameState: GameState;
  onHit: () => void;
  onStand: () => void;
  onDouble: () => void;
  isLoading: boolean;
  message: string;
  escrowBalance: number;
  isMuted: boolean;
  onToggleMute: () => void;
}) {
  const playerHand = gameState.playerHand.slice(0, gameState.playerHandLen);
  const dealerUp = cardName(gameState.dealerHand[0]);
  const pv = handValue(gameState.playerHand, gameState.playerHandLen);
  const canDouble = gameState.playerHandLen === 2;
  const betSol = gameState.bet.toNumber() / LAMPORTS_PER_SOL;
  const showDots = message && (message.includes("Dealer") || message.includes("Dealing"));

  return (
    <div className="retro-frame" style={{ position: "relative" }}>
      <button className="retro-btn retro-btn-small retro-mute-corner" onClick={onToggleMute}>
        ♪ {isMuted ? "OFF" : "ON"}
      </button>
      <div className="retro-table">
        <div className="retro-hand-area">
          <div className="retro-label">DEALER</div>
          <div className="retro-cards">
            <span className="retro-card retro-card-deal" style={{ animationDelay: "0ms" }}>
              {dealerUp}
            </span>
            <span className="retro-card retro-card-back retro-card-deal" style={{ animationDelay: "150ms" }}>
              ??
            </span>
          </div>
        </div>

        <div className="retro-divider" />

        <div className="retro-hand-area">
          <div className="retro-label">YOU ({pv})</div>
          <div className="retro-cards">
            {playerHand.map((c: number, i: number) => (
              <span
                key={i}
                className="retro-card retro-card-deal"
                style={{ animationDelay: `${i * 150}ms` }}
              >
                {cardName(c)}
              </span>
            ))}
          </div>
        </div>
      </div>

      <div className="retro-bet-display">
        Bet: {betSol} SOL
        <span style={{ opacity: 0.6, marginLeft: "8px", fontSize: "8px" }}>
          ESCROW: {escrowBalance.toFixed(2)}
        </span>
      </div>

      <div className="retro-dialogue">
        {message ? (
          <div>{message}{showDots && <ThinkingDots />}</div>
        ) : (
          <div className="retro-actions">
            <button className="retro-btn" disabled={isLoading} onClick={onHit}>
              HIT
              <span className="retro-keyhints">H</span>
            </button>
            <button className="retro-btn" disabled={isLoading} onClick={onStand}>
              STAND
              <span className="retro-keyhints">S</span>
            </button>
            {canDouble && (
              <button className="retro-btn" disabled={isLoading} onClick={onDouble}>
                DOUBLE
                <span className="retro-keyhints">D</span>
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

const PARTICLE_STYLES: React.CSSProperties[] = Array.from({ length: 10 }).map((_, i) => ({
  "--x": `${((((i * 7 + 3) % 10) / 10) - 0.5) * 200}px`,
  "--delay": `${((i * 3 + 1) % 10) * 0.04}s`,
} as React.CSSProperties));

function ResultScreen({
  gameState,
  statusKey,
  onContinue,
  onReplay,
  isLoading,
  message,
  dealerRevealed,
  setDealerRevealed,
  isMuted,
  onToggleMute,
}: {
  gameState: GameState;
  statusKey: string;
  onContinue: () => void;
  onReplay: () => void;
  isLoading: boolean;
  message: string;
  dealerRevealed: boolean;
  setDealerRevealed: (v: boolean) => void;
  isMuted: boolean;
  onToggleMute: () => void;
}) {
  const playerHand = gameState.playerHand.slice(0, gameState.playerHandLen);
  const dealerHand = gameState.dealerHand.slice(0, gameState.dealerHandLen);
  const pv = handValue(gameState.playerHand, gameState.playerHandLen);
  const dv = handValue(gameState.dealerHand, gameState.dealerHandLen);
  const betSol = gameState.bet.toNumber() / LAMPORTS_PER_SOL;

  useEffect(() => {
    setDealerRevealed(false);
    const t = setTimeout(() => setDealerRevealed(true), 400);
    return () => clearTimeout(t);
  }, [setDealerRevealed]);

  const resultText: Record<string, string> = {
    playerBlackjack: "BLACKJACK!",
    playerWon: "YOU WIN!",
    dealerWon: "DEALER WINS",
    push: "PUSH",
  };

  const resultClass: Record<string, string> = {
    playerBlackjack: "retro-result-win",
    playerWon: "retro-result-win",
    dealerWon: "retro-result-lose",
    push: "retro-result-push",
  };

  const payoutText: Record<string, string> = {
    playerBlackjack: `+${(betSol * 1.5).toFixed(4)} SOL`,
    playerWon: `+${betSol.toFixed(4)} SOL`,
    dealerWon: `-${betSol.toFixed(4)} SOL`,
    push: "Bet returned",
  };

  const isWin = statusKey === "playerWon" || statusKey === "playerBlackjack";

  return (
    <div className="retro-frame" style={{ position: "relative" }}>
      <button className="retro-btn retro-btn-small retro-mute-corner" onClick={onToggleMute}>
        ♪ {isMuted ? "OFF" : "ON"}
      </button>
      <div className="retro-table">
        <div className="retro-hand-area">
          <div className="retro-label">DEALER ({dealerRevealed ? dv : "?"})</div>
          <div className="retro-cards">
            {dealerHand.map((c: number, i: number) => (
              <span key={i} className={`retro-card retro-card-deal ${i > 0 && !dealerRevealed ? "retro-card-flip-in" : ""}`}
                style={{ animationDelay: `${i * 200}ms` }}>
                {i > 0 && !dealerRevealed ? "??" : cardName(c)}
              </span>
            ))}
          </div>
        </div>

        <div className="retro-divider" />

        <div className="retro-hand-area">
          <div className="retro-label">YOU ({pv})</div>
          <div className="retro-cards">
            {playerHand.map((c: number, i: number) => (
              <span
                key={i}
                className={`retro-card ${dealerRevealed && isWin ? "retro-card-celebrate" : ""}`}
                style={dealerRevealed && isWin ? { animationDelay: `${i * 100}ms` } : undefined}
              >
                {cardName(c)}
              </span>
            ))}
          </div>
        </div>
      </div>

      <div className="retro-bet-display">Bet: {betSol} SOL</div>

      <div className="retro-dialogue" style={{ position: "relative" }}>
        <div className={`retro-result ${resultClass[statusKey] || ""}`}>
          {dealerRevealed ? (resultText[statusKey] || statusKey) : "..."}
        </div>
        {dealerRevealed && <div className="retro-payout">{payoutText[statusKey] || ""}</div>}
        {dealerRevealed && (
          message ? (
            <div>{message}</div>
          ) : (
            <div className="retro-actions">
              <button
                className="retro-btn retro-btn-primary"
                disabled={isLoading}
                onClick={onContinue}
              >
                ► CONTINUE
                <span className="retro-keyhints">ENTER</span>
              </button>
              <button
                className="retro-btn"
                disabled={isLoading}
                onClick={onReplay}
              >
                ► REPLAY
                <span className="retro-keyhints">R</span>
              </button>
            </div>
          )
        )}
        {dealerRevealed && isWin && (
          <div className="retro-particles">
            {PARTICLE_STYLES.map((style, i) => (
              <span
                key={i}
                className="retro-particle"
                style={style}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function HistoryScreen({
  history,
  stats,
  onBack,
}: {
  history: GameHistoryEntry[];
  stats: { totalGames: number; wins: number; losses: number; pushes: number; blackjacks: number; netSol: number };
  onBack: () => void;
}) {
  const resultBadge: Record<string, string> = {
    win: "W",
    blackjack: "BJ",
    loss: "L",
    push: "P",
  };

  const resultBadgeClass: Record<string, string> = {
    win: "retro-badge-win",
    blackjack: "retro-badge-win",
    loss: "retro-badge-loss",
    push: "retro-badge-push",
  };

  return (
    <div className="retro-frame">
      <div className="retro-subtitle" style={{ fontSize: "14px", marginBottom: "4px" }}>GAME LOG</div>
      <div className="retro-stats">
        {stats.totalGames} games | W:{stats.wins + stats.blackjacks} L:{stats.losses} P:{stats.pushes} |{" "}
        {stats.netSol >= 0 ? "+" : ""}{stats.netSol.toFixed(4)} SOL
      </div>

      <div className="retro-history-list">
        {history.length === 0 ? (
          <div className="retro-subtitle">No games yet</div>
        ) : (
          history.map((entry, i) => (
            <div key={i} className="retro-history-entry">
              <span className="retro-history-date">
                {new Date(entry.timestamp).toLocaleDateString(undefined, { month: "short", day: "numeric" })}
              </span>
              <span className={`retro-history-badge ${resultBadgeClass[entry.result] || ""}`}>
                {resultBadge[entry.result] || "?"}
              </span>
              <span className="retro-history-bet">{entry.betSol} SOL</span>
              <span className="retro-history-payout">
                {entry.payoutSol > 0 ? `+${entry.payoutSol.toFixed(2)}` : "0"}
              </span>
              {entry.txSignature && (
                <a
                  className="retro-history-tx"
                  href={explorerTxUrl(entry.txSignature)}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  TX
                </a>
              )}
            </div>
          ))
        )}
      </div>

      <button className="retro-btn retro-btn-primary" onClick={onBack}>
        ► BACK
      </button>
    </div>
  );
}

function DpadOverlay({
  screen,
  actions,
  disabled,
}: {
  screen: Screen;
  actions: { onA?: () => void; onB?: () => void; onUp?: () => void; onDown?: () => void; onLeft?: () => void; onRight?: () => void };
  disabled: boolean;
}) {
  const labelA: Record<Screen, string> = {
    title: "PLAY",
    bet: "BET",
    playing: "HIT",
    result: "OK",
    history: "",
  };
  const labelB: Record<Screen, string> = {
    title: "",
    bet: "",
    playing: "STAND",
    result: "REPLAY",
    history: "BACK",
  };
  const labelUp: Record<Screen, string> = {
    title: "",
    bet: "",
    playing: actions.onUp ? "DBL" : "",
    result: "",
    history: "",
  };

  return (
    <div className="retro-dpad-overlay">
      <div className="retro-dpad">
        <button
          className="retro-dpad-btn dpad-up"
          disabled={disabled || !actions.onUp}
          onClick={actions.onUp}
        >
          ▲
        </button>
        <button
          className="retro-dpad-btn dpad-left"
          disabled={disabled || !actions.onLeft}
          onClick={actions.onLeft}
          style={actions.onLeft ? undefined : { opacity: 0 }}
        >
          ◀
        </button>
        <div className="retro-dpad-btn dpad-center" />
        <button
          className="retro-dpad-btn dpad-right"
          disabled={disabled || !actions.onRight}
          onClick={actions.onRight}
          style={actions.onRight ? undefined : { opacity: 0 }}
        >
          ▶
        </button>
        <button
          className="retro-dpad-btn dpad-down"
          disabled={disabled || !actions.onDown}
          onClick={actions.onDown}
        >
          ▼
        </button>
      </div>

      <div className="retro-ab-buttons">
        <button
          className="retro-ab-btn"
          disabled={disabled || !actions.onA}
          onClick={actions.onA}
        >
          A
          {labelA[screen] && <span className="retro-dpad-label">{labelA[screen]}</span>}
        </button>
        <button
          className="retro-ab-btn"
          disabled={disabled || !actions.onB}
          onClick={actions.onB}
        >
          B
          {labelB[screen] && <span className="retro-dpad-label">{labelB[screen]}</span>}
        </button>
      </div>

      {labelUp[screen] && (
        <span className="retro-dpad-label" style={{ position: "absolute", left: "60px", bottom: "120px" }}>
          {labelUp[screen]}
        </span>
      )}
    </div>
  );
}
