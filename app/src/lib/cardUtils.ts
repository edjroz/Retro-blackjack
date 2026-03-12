const RANKS = ["A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"];
const SUIT_SYMBOLS = ["♥", "♦", "♣", "♠"];
const SUIT_NAMES = ["Hearts", "Diamonds", "Clubs", "Spades"];

export function cardRank(card: number): string {
  return RANKS[card % 13];
}

export function cardSuitSymbol(card: number): string {
  return SUIT_SYMBOLS[Math.floor(card / 13)];
}

export function cardSuitName(card: number): string {
  return SUIT_NAMES[Math.floor(card / 13)];
}

export function cardName(card: number): string {
  return `${cardRank(card)}${cardSuitSymbol(card)}`;
}

export function isRed(card: number): boolean {
  const suit = Math.floor(card / 13);
  return suit === 0 || suit === 1; // Hearts or Diamonds
}

export function formatHand(hand: number[], len: number): string {
  return hand
    .slice(0, len)
    .map((c) => cardName(c))
    .join("  ");
}

export function handValue(hand: number[], len: number): number {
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
