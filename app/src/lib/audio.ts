export type SoundName =
  | "cardDeal"
  | "chipToss"
  | "hit"
  | "stand"
  | "win"
  | "lose"
  | "push"
  | "blackjack"
  | "bust"
  | "buttonPress";

let ctx: AudioContext | null = null;
let muted = false;

function getCtx(): AudioContext {
  if (!ctx) {
    ctx = new AudioContext();
  }
  return ctx;
}

function tone(
  ac: AudioContext,
  freq: number,
  type: OscillatorType,
  duration: number,
  startTime: number,
  gain = 0.15
) {
  const osc = ac.createOscillator();
  const g = ac.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, startTime);
  g.gain.setValueAtTime(gain, startTime);
  g.gain.linearRampToValueAtTime(0, startTime + duration);
  osc.connect(g);
  g.connect(ac.destination);
  osc.start(startTime);
  osc.stop(startTime + duration);
}

function noise(ac: AudioContext, duration: number, startTime: number, gain = 0.1) {
  const bufferSize = ac.sampleRate * duration;
  const buffer = ac.createBuffer(1, bufferSize, ac.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < bufferSize; i++) {
    data[i] = Math.random() * 2 - 1;
  }
  const src = ac.createBufferSource();
  src.buffer = buffer;
  const g = ac.createGain();
  g.gain.setValueAtTime(gain, startTime);
  g.gain.linearRampToValueAtTime(0, startTime + duration);
  src.connect(g);
  g.connect(ac.destination);
  src.start(startTime);
  src.stop(startTime + duration);
}

const sounds: Record<SoundName, (ac: AudioContext) => void> = {
  cardDeal(ac) {
    const t = ac.currentTime;
    tone(ac, 1800, "square", 0.03, t, 0.08);
  },
  chipToss(ac) {
    const t = ac.currentTime;
    tone(ac, 800, "square", 0.05, t, 0.1);
    tone(ac, 600, "square", 0.05, t + 0.03, 0.08);
    tone(ac, 400, "square", 0.04, t + 0.06, 0.06);
  },
  hit(ac) {
    const t = ac.currentTime;
    tone(ac, 660, "triangle", 0.05, t, 0.12);
  },
  stand(ac) {
    const t = ac.currentTime;
    tone(ac, 330, "square", 0.08, t, 0.1);
  },
  win(ac) {
    const t = ac.currentTime;
    tone(ac, 523, "square", 0.1, t, 0.12);
    tone(ac, 659, "square", 0.1, t + 0.1, 0.12);
    tone(ac, 784, "square", 0.15, t + 0.2, 0.12);
  },
  lose(ac) {
    const t = ac.currentTime;
    tone(ac, 440, "square", 0.1, t, 0.1);
    tone(ac, 330, "square", 0.15, t + 0.1, 0.1);
  },
  push(ac) {
    const t = ac.currentTime;
    tone(ac, 440, "triangle", 0.1, t, 0.1);
  },
  blackjack(ac) {
    const t = ac.currentTime;
    const notes = [523, 659, 784, 1047, 1319];
    notes.forEach((freq, i) => {
      tone(ac, freq, "square", 0.08, t + i * 0.08, 0.12);
    });
  },
  bust(ac) {
    const t = ac.currentTime;
    noise(ac, 0.1, t, 0.12);
    tone(ac, 120, "square", 0.1, t + 0.02, 0.15);
  },
  buttonPress(ac) {
    const t = ac.currentTime;
    tone(ac, 1200, "square", 0.02, t, 0.06);
  },
};

export function playSound(name: SoundName): void {
  if (muted) return;
  try {
    const ac = getCtx();
    if (ac.state === "suspended") {
      ac.resume();
    }
    sounds[name](ac);
  } catch {
    // silently ignore audio errors
  }
}

export function setMuted(value: boolean): void {
  muted = value;
}

export function isMuted(): boolean {
  return muted;
}
