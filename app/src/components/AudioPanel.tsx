import { useState, useRef, useEffect } from "react";

export function AudioPanel({
  bgmVol,
  sfxVol,
  onBgmChange,
  onSfxChange,
  position,
}: {
  bgmVol: number;
  sfxVol: number;
  onBgmChange: (vol: number) => void;
  onSfxChange: (vol: number) => void;
  position: "bottom" | "corner";
}) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function handleClick(e: MouseEvent) {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, [open]);

  return (
    <div className="retro-audio-panel-wrap" ref={wrapRef}>
      <button
        className="retro-btn retro-btn-small"
        onClick={() => setOpen((o) => !o)}
      >
        ♪
      </button>
      {open && (
        <div className={`retro-audio-popup ${position === "corner" ? "retro-audio-popup-down" : ""}`}>
          <label className="retro-audio-row">
            <span>BGM</span>
            <input
              type="range"
              min="0"
              max="1"
              step="0.01"
              value={bgmVol}
              onChange={(e) => onBgmChange(parseFloat(e.target.value))}
            />
          </label>
          <label className="retro-audio-row">
            <span>SFX</span>
            <input
              type="range"
              min="0"
              max="1"
              step="0.01"
              value={sfxVol}
              onChange={(e) => onSfxChange(parseFloat(e.target.value))}
            />
          </label>
        </div>
      )}
    </div>
  );
}
