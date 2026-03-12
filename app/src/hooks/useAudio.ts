import { useState, useCallback, useRef } from "react";
import {
  playSound,
  setSfxVolume,
  setBgmVolume,
  startBgm,
  stopBgm,
  isBgmPlaying,
  type SoundName,
} from "../lib/audio";

const BGM_KEY = "retro-blackjack-bgm-vol";
const SFX_KEY = "retro-blackjack-sfx-vol";
const OLD_MUTED_KEY = "retro-blackjack-muted";

function loadVolume(key: string): number {
  // Migrate old muted boolean
  const oldMuted = localStorage.getItem(OLD_MUTED_KEY);
  if (oldMuted !== null) {
    const val = oldMuted === "true" ? 0 : 1;
    localStorage.setItem(BGM_KEY, String(val));
    localStorage.setItem(SFX_KEY, String(val));
    localStorage.removeItem(OLD_MUTED_KEY);
  }

  const stored = localStorage.getItem(key);
  if (stored !== null) {
    const parsed = parseFloat(stored);
    // Migrate old index values (0-3 integers) to floats
    if (Number.isInteger(parsed) && parsed >= 0 && parsed <= 3) {
      const floats = [0, 0.33, 0.66, 1.0];
      const converted = floats[parsed];
      localStorage.setItem(key, String(converted));
      return converted;
    }
    if (!isNaN(parsed) && parsed >= 0 && parsed <= 1) return parsed;
  }
  return 1; // default full volume
}

export function useAudio() {
  const [bgmVol, setBgmVolState] = useState<number>(() => {
    const vol = loadVolume(BGM_KEY);
    setBgmVolume(vol);
    return vol;
  });
  const [sfxVol, setSfxVolState] = useState<number>(() => {
    const vol = loadVolume(SFX_KEY);
    setSfxVolume(vol);
    return vol;
  });

  const bgmPlayingRef = useRef(false);

  const setBgmVol = useCallback((vol: number) => {
    setBgmVolume(vol);
    setBgmVolState(vol);
    localStorage.setItem(BGM_KEY, String(vol));
    if (vol > 0 && !bgmPlayingRef.current) {
      startBgm();
      bgmPlayingRef.current = true;
    } else if (vol === 0) {
      stopBgm();
      bgmPlayingRef.current = false;
    }
  }, []);

  const setSfxVol = useCallback((vol: number) => {
    setSfxVolume(vol);
    setSfxVolState(vol);
    localStorage.setItem(SFX_KEY, String(vol));
  }, []);

  const play = useCallback((name: SoundName) => {
    playSound(name);
  }, []);

  const startMusic = useCallback(() => {
    if (bgmVol > 0) {
      startBgm();
      bgmPlayingRef.current = true;
    }
  }, [bgmVol]);

  const stopMusic = useCallback(() => {
    stopBgm();
    bgmPlayingRef.current = false;
  }, []);

  // Sync ref with actual BGM state on mount
  bgmPlayingRef.current = isBgmPlaying();

  return {
    bgmVol,
    sfxVol,
    setBgmVol,
    setSfxVol,
    play,
    startMusic,
    stopMusic,
  };
}
