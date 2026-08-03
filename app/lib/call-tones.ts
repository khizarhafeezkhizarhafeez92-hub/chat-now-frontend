"use client";

// Ring tones are synthesised instead of shipped as audio files: no binary assets to
// load, nothing to buffer before the first ring, and it works offline.

type ToneKind = "incoming" | "outgoing";

let audioContext: AudioContext | null = null;
let activeTone: { stop: () => void } | null = null;

function getContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const Ctor = window.AudioContext
    ?? (window as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!audioContext) audioContext = new Ctor();
  return audioContext;
}

export function startCallTone(kind: ToneKind) {
  stopCallTone();
  const context = getContext();
  if (!context) return;

  // Browsers start the context suspended until the page has been interacted with.
  // If the user has not touched the page yet this stays silent rather than throwing.
  void context.resume().catch(() => undefined);

  const master = context.createGain();
  master.gain.value = kind === "incoming" ? 0.16 : 0.08;
  master.connect(context.destination);

  const burst = (frequency: number, startAt: number, length: number) => {
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = "sine";
    oscillator.frequency.value = frequency;
    // Short fades — stepping the gain instantly produces an audible click.
    gain.gain.setValueAtTime(0, startAt);
    gain.gain.linearRampToValueAtTime(1, startAt + 0.02);
    gain.gain.setValueAtTime(1, startAt + length - 0.02);
    gain.gain.linearRampToValueAtTime(0, startAt + length);
    oscillator.connect(gain).connect(master);
    oscillator.start(startAt);
    oscillator.stop(startAt + length + 0.02);
  };

  let stopped = false;
  const cycle = () => {
    if (stopped) return;
    const now = context.currentTime;
    if (kind === "incoming") {
      // Handset-style double ring.
      [0, 0.45, 1.1, 1.55].forEach((offset, index) => {
        burst(index % 2 === 0 ? 440 : 620, now + offset, 0.4);
      });
    } else {
      // Standard 440 + 480 Hz ringback the caller hears while waiting.
      burst(440, now, 1.1);
      burst(480, now, 1.1);
    }
  };

  cycle();
  const interval = window.setInterval(cycle, kind === "incoming" ? 4000 : 3600);

  activeTone = {
    stop: () => {
      stopped = true;
      window.clearInterval(interval);
      master.disconnect();
    },
  };
}

export function stopCallTone() {
  activeTone?.stop();
  activeTone = null;
}
