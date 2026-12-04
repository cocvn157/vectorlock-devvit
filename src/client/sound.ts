let audioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!audioCtx) {
    try {
      audioCtx = new Ctor();
    } catch {
      return null;
    }
  }
  if (audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

function playTone(
  freq: number,
  durationSec: number,
  type: OscillatorType,
  gainPeak: number,
  startOffsetSec = 0
): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  const now = ctx.currentTime + startOffsetSec;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, now);
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(gainPeak, now + 0.006);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + durationSec + 0.01);
}

export function playTumblerClick(muted: boolean, alignedHit = false): void {
  if (muted) return;
  // Crisp escapement tick
  playTone(1320, 0.032, 'triangle', 0.07, 0);
  playTone(440, 0.045, 'sine', 0.05, 0.008);
  if (alignedHit) {
    // Brass pin drop into 12:00 keyway
    playTone(1760, 0.085, 'sine', 0.06, 0.025);
  }
}

export function playBlockedPin(muted: boolean): void {
  if (muted) return;
  playTone(195, 0.07, 'square', 0.04, 0);
  playTone(155, 0.08, 'triangle', 0.045, 0.035);
}

export function playGateRelease(muted: boolean): void {
  if (muted) return;
  playTone(784, 0.07, 'triangle', 0.06, 0);
  playTone(1174, 0.11, 'sine', 0.065, 0.055);
}

export function playVaultOpen(muted: boolean): void {
  if (muted) return;
  playTone(523.25, 0.14, 'triangle', 0.075, 0);
  playTone(659.25, 0.16, 'triangle', 0.075, 0.085);
  playTone(783.99, 0.22, 'sine', 0.085, 0.17);
  playTone(1046.5, 0.28, 'sine', 0.07, 0.25);
}
