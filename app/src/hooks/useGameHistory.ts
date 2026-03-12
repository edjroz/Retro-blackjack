import { useState, useCallback } from "react";

export interface GameHistoryEntry {
  timestamp: number;
  result: "win" | "loss" | "push" | "blackjack";
  betSol: number;
  payoutSol: number;
  txSignature?: string;
}

export interface GameStats {
  totalGames: number;
  wins: number;
  losses: number;
  pushes: number;
  blackjacks: number;
  netSol: number;
}

const STORAGE_KEY = "blackjack-history";
const MAX_ENTRIES = 100;

function loadHistory(): GameHistoryEntry[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function computeStats(history: GameHistoryEntry[]): GameStats {
  let wins = 0, losses = 0, pushes = 0, blackjacks = 0, netSol = 0;
  for (const e of history) {
    if (e.result === "win") wins++;
    else if (e.result === "loss") losses++;
    else if (e.result === "push") pushes++;
    else if (e.result === "blackjack") blackjacks++;
    netSol += e.payoutSol - e.betSol;
  }
  return { totalGames: history.length, wins, losses, pushes, blackjacks, netSol };
}

export function useGameHistory() {
  const [history, setHistory] = useState<GameHistoryEntry[]>(loadHistory);

  const addResult = useCallback(
    (result: GameHistoryEntry["result"], betSol: number, payoutSol: number, txSignature?: string) => {
      const entry: GameHistoryEntry = {
        timestamp: Date.now(),
        result,
        betSol,
        payoutSol,
        txSignature,
      };
      setHistory((prev) => {
        const next = [entry, ...prev].slice(0, MAX_ENTRIES);
        localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
        return next;
      });
    },
    []
  );

  const stats = computeStats(history);

  return { history, stats, addResult };
}
