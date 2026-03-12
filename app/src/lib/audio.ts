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
let sfxGain: GainNode | null = null;
let sfxVolume = 1;
let bgmVolume = 1;

function getCtx(): AudioContext {
  if (!ctx) {
    ctx = new AudioContext();
  }
  return ctx;
}

function getSfxGain(): GainNode {
  const ac = getCtx();
  if (!sfxGain) {
    sfxGain = ac.createGain();
    sfxGain.connect(ac.destination);
  }
  return sfxGain;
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
  g.connect(getSfxGain());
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
  g.connect(getSfxGain());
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
  if (sfxVolume === 0) return;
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

export function setSfxVolume(level: number): void {
  sfxVolume = level;
  if (sfxGain) {
    sfxGain.gain.value = level;
  }
}

export function setBgmVolume(level: number): void {
  bgmVolume = level;
  if (bgmGain) {
    bgmGain.gain.value = BGM_VOLUME * level;
  }
}

/* ── BGM Engine ─────────────────────────────────────────────── */

const BGM_VOLUME = 0.055;
const BPM = 110;
const BEAT = 60 / BPM; // ~0.545s per beat
const LOOP_BEATS = 32; // 8 bars of 4/4
const LOOP_DURATION = LOOP_BEATS * BEAT;
const SCHEDULE_AHEAD = 0.2; // seconds to look ahead
const SCHEDULE_INTERVAL = 100; // ms between scheduler ticks

let bgmGain: GainNode | null = null;
let bgmPlaying = false;
let bgmIntervalId: ReturnType<typeof setInterval> | null = null;
let bgmNextBeat = 0; // absolute time of next loop start

type NoteEvent = {
  beat: number;
  freq: number;
  type: OscillatorType | "noise";
  duration: number;
  gain: number;
};

// Chill jazz loop — Cm → Fm → G → Cm progression (8 bars, 32 beats)
// Bass (square, low register)
const bassLine: NoteEvent[] = [
  // Bar 1-2: Cm
  { beat: 0, freq: 130.81, type: "square", duration: 0.4, gain: 0.04 },
  { beat: 1, freq: 130.81, type: "square", duration: 0.4, gain: 0.035 },
  { beat: 2, freq: 155.56, type: "square", duration: 0.4, gain: 0.04 },
  { beat: 3, freq: 130.81, type: "square", duration: 0.4, gain: 0.035 },
  { beat: 4, freq: 130.81, type: "square", duration: 0.4, gain: 0.04 },
  { beat: 5, freq: 155.56, type: "square", duration: 0.4, gain: 0.035 },
  { beat: 6, freq: 164.81, type: "square", duration: 0.4, gain: 0.04 },
  { beat: 7, freq: 130.81, type: "square", duration: 0.4, gain: 0.035 },
  // Bar 3-4: Fm
  { beat: 8, freq: 174.61, type: "square", duration: 0.4, gain: 0.04 },
  { beat: 9, freq: 174.61, type: "square", duration: 0.4, gain: 0.035 },
  { beat: 10, freq: 196.0, type: "square", duration: 0.4, gain: 0.04 },
  { beat: 11, freq: 174.61, type: "square", duration: 0.4, gain: 0.035 },
  { beat: 12, freq: 174.61, type: "square", duration: 0.4, gain: 0.04 },
  { beat: 13, freq: 196.0, type: "square", duration: 0.4, gain: 0.035 },
  { beat: 14, freq: 207.65, type: "square", duration: 0.4, gain: 0.04 },
  { beat: 15, freq: 174.61, type: "square", duration: 0.4, gain: 0.035 },
  // Bar 5-6: G
  { beat: 16, freq: 196.0, type: "square", duration: 0.4, gain: 0.04 },
  { beat: 17, freq: 196.0, type: "square", duration: 0.4, gain: 0.035 },
  { beat: 18, freq: 220.0, type: "square", duration: 0.4, gain: 0.04 },
  { beat: 19, freq: 196.0, type: "square", duration: 0.4, gain: 0.035 },
  { beat: 20, freq: 196.0, type: "square", duration: 0.4, gain: 0.04 },
  { beat: 21, freq: 233.08, type: "square", duration: 0.4, gain: 0.035 },
  { beat: 22, freq: 196.0, type: "square", duration: 0.4, gain: 0.04 },
  { beat: 23, freq: 185.0, type: "square", duration: 0.4, gain: 0.035 },
  // Bar 7-8: Cm (resolve)
  { beat: 24, freq: 130.81, type: "square", duration: 0.4, gain: 0.04 },
  { beat: 25, freq: 130.81, type: "square", duration: 0.4, gain: 0.035 },
  { beat: 26, freq: 155.56, type: "square", duration: 0.4, gain: 0.04 },
  { beat: 27, freq: 164.81, type: "square", duration: 0.4, gain: 0.035 },
  { beat: 28, freq: 130.81, type: "square", duration: 0.4, gain: 0.04 },
  { beat: 29, freq: 155.56, type: "square", duration: 0.4, gain: 0.035 },
  { beat: 30, freq: 164.81, type: "square", duration: 0.4, gain: 0.04 },
  { beat: 31, freq: 130.81, type: "square", duration: 0.5, gain: 0.035 },
];

// Melody/chord stabs (triangle, higher register, off-beat swing feel)
const melody: NoteEvent[] = [
  // Bar 1-2: Cm arpeggios
  { beat: 0.5, freq: 523.25, type: "triangle", duration: 0.12, gain: 0.03 },
  { beat: 1.5, freq: 622.25, type: "triangle", duration: 0.1, gain: 0.025 },
  { beat: 2.5, freq: 783.99, type: "triangle", duration: 0.12, gain: 0.03 },
  { beat: 4.5, freq: 622.25, type: "triangle", duration: 0.1, gain: 0.025 },
  { beat: 5.5, freq: 523.25, type: "triangle", duration: 0.12, gain: 0.03 },
  { beat: 7.0, freq: 783.99, type: "triangle", duration: 0.15, gain: 0.025 },
  // Bar 3-4: Fm arpeggios
  { beat: 8.5, freq: 698.46, type: "triangle", duration: 0.12, gain: 0.03 },
  { beat: 9.5, freq: 830.61, type: "triangle", duration: 0.1, gain: 0.025 },
  { beat: 10.5, freq: 1046.5, type: "triangle", duration: 0.12, gain: 0.03 },
  { beat: 12.5, freq: 830.61, type: "triangle", duration: 0.1, gain: 0.025 },
  { beat: 13.5, freq: 698.46, type: "triangle", duration: 0.12, gain: 0.03 },
  { beat: 15.0, freq: 1046.5, type: "triangle", duration: 0.15, gain: 0.025 },
  // Bar 5-6: G arpeggios
  { beat: 16.5, freq: 783.99, type: "triangle", duration: 0.12, gain: 0.03 },
  { beat: 17.5, freq: 987.77, type: "triangle", duration: 0.1, gain: 0.025 },
  { beat: 18.5, freq: 1174.66, type: "triangle", duration: 0.12, gain: 0.03 },
  { beat: 20.5, freq: 987.77, type: "triangle", duration: 0.1, gain: 0.025 },
  { beat: 21.5, freq: 783.99, type: "triangle", duration: 0.12, gain: 0.03 },
  { beat: 23.0, freq: 1174.66, type: "triangle", duration: 0.15, gain: 0.025 },
  // Bar 7-8: Cm resolve
  { beat: 24.5, freq: 523.25, type: "triangle", duration: 0.12, gain: 0.03 },
  { beat: 25.5, freq: 622.25, type: "triangle", duration: 0.1, gain: 0.025 },
  { beat: 26.5, freq: 783.99, type: "triangle", duration: 0.15, gain: 0.03 },
  { beat: 28.5, freq: 622.25, type: "triangle", duration: 0.1, gain: 0.025 },
  { beat: 29.5, freq: 523.25, type: "triangle", duration: 0.12, gain: 0.03 },
  { beat: 31.0, freq: 783.99, type: "triangle", duration: 0.18, gain: 0.025 },
];

// Hi-hat rhythm (noise bursts on eighth notes, very quiet)
const hihat: NoteEvent[] = [];
for (let b = 0; b < LOOP_BEATS; b += 0.5) {
  hihat.push({
    beat: b,
    freq: 0,
    type: "noise",
    duration: 0.02,
    gain: b % 1 === 0 ? 0.02 : 0.012,
  });
}

const allNotes: NoteEvent[] = [...bassLine, ...melody, ...hihat].sort(
  (a, b) => a.beat - b.beat
);

function scheduleBgmNote(ac: AudioContext, note: NoteEvent, time: number) {
  if (note.type === "noise") {
    const bufSize = ac.sampleRate * note.duration;
    const buffer = ac.createBuffer(1, bufSize, ac.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufSize; i++) data[i] = Math.random() * 2 - 1;
    const src = ac.createBufferSource();
    src.buffer = buffer;
    const g = ac.createGain();
    g.gain.setValueAtTime(note.gain, time);
    g.gain.linearRampToValueAtTime(0, time + note.duration);
    src.connect(g);
    g.connect(bgmGain!);
    src.start(time);
    src.stop(time + note.duration);
  } else {
    const osc = ac.createOscillator();
    const g = ac.createGain();
    osc.type = note.type;
    osc.frequency.setValueAtTime(note.freq, time);
    g.gain.setValueAtTime(note.gain, time);
    g.gain.linearRampToValueAtTime(0, time + note.duration);
    osc.connect(g);
    g.connect(bgmGain!);
    osc.start(time);
    osc.stop(time + note.duration);
  }
}

export function startBgm(): void {
  if (bgmPlaying) return;
  try {
    const ac = getCtx();
    if (ac.state === "suspended") ac.resume();

    if (!bgmGain) {
      bgmGain = ac.createGain();
      bgmGain.connect(ac.destination);
    }
    bgmGain.gain.value = BGM_VOLUME * bgmVolume;

    bgmPlaying = true;
    bgmNextBeat = ac.currentTime + 0.1; // small delay before first note
    let lastScheduledTo = bgmNextBeat;

    bgmIntervalId = setInterval(() => {
      if (!bgmPlaying) return;
      const now = ac.currentTime;
      const scheduleEnd = now + SCHEDULE_AHEAD;

      // Schedule notes in the look-ahead window
      while (lastScheduledTo < scheduleEnd) {
        // Find which loop iteration and position we're in
        const loopStart =
          bgmNextBeat +
          Math.floor((lastScheduledTo - bgmNextBeat) / LOOP_DURATION) *
            LOOP_DURATION;

        for (const note of allNotes) {
          const noteTime = loopStart + note.beat * BEAT;
          if (noteTime >= lastScheduledTo && noteTime < scheduleEnd) {
            scheduleBgmNote(ac, note, noteTime);
          }
        }
        lastScheduledTo = scheduleEnd;
      }
    }, SCHEDULE_INTERVAL);
  } catch {
    // silently ignore audio errors
  }
}

export function isBgmPlaying(): boolean {
  return bgmPlaying;
}

export function stopBgm(): void {
  bgmPlaying = false;
  if (bgmIntervalId !== null) {
    clearInterval(bgmIntervalId);
    bgmIntervalId = null;
  }
}
