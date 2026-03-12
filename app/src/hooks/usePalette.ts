import { useState, useEffect, useCallback } from "react";
import { PALETTES } from "../lib/constants";
import type { PaletteName } from "../lib/constants";

const STORAGE_KEY = "blackjack-palette";
const PALETTE_NAMES: PaletteName[] = ["classic", "pocket", "light", "neon", "teal"];

function applyPalette(name: PaletteName) {
  const p = PALETTES[name];
  const s = document.documentElement.style;
  s.setProperty("--retro-lightest", p.lightest);
  s.setProperty("--retro-light", p.light);
  s.setProperty("--retro-dark", p.dark);
  s.setProperty("--retro-darkest", p.darkest);
}

export function usePalette() {
  const [palette, setPaletteState] = useState<PaletteName>(() => {
    const stored = localStorage.getItem(STORAGE_KEY) as PaletteName | null;
    return stored && stored in PALETTES ? stored : "classic";
  });

  useEffect(() => {
    applyPalette(palette);
  }, [palette]);

  const setPalette = useCallback((name: PaletteName) => {
    localStorage.setItem(STORAGE_KEY, name);
    setPaletteState(name);
  }, []);

  const cyclePalette = useCallback(() => {
    const idx = PALETTE_NAMES.indexOf(palette);
    const next = PALETTE_NAMES[(idx + 1) % PALETTE_NAMES.length];
    setPalette(next);
  }, [palette, setPalette]);

  return { palette, setPalette, cyclePalette };
}
