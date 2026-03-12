import { useState, useCallback } from "react";
import { playSound, setMuted, type SoundName } from "../lib/audio";

const STORAGE_KEY = "retro-blackjack-muted";

export function useAudio() {
  const [muted, setMutedState] = useState<boolean>(() => {
    return localStorage.getItem(STORAGE_KEY) === "true";
  });

  // Sync initial muted state to engine
  setMuted(muted);

  const toggleMute = useCallback(() => {
    setMutedState((prev) => {
      const next = !prev;
      localStorage.setItem(STORAGE_KEY, String(next));
      setMuted(next);
      return next;
    });
  }, []);

  const play = useCallback((name: SoundName) => {
    playSound(name);
  }, []);

  return { isMuted: muted, toggleMute, play };
}
