const CHIME_NOTES_HZ = [880, 1318.51] as const;
const CHIME_NOTE_GAP_SECONDS = 0.11;
const CHIME_NOTE_LENGTH_SECONDS = 0.36;
const CHIME_PEAK_GAIN = 0.18;

let sharedContext: AudioContext | null = null;

function createAudioContext(): AudioContext | null {
  if (typeof AudioContext === "undefined") return null;
  try {
    return new AudioContext();
  } catch {
    return null;
  }
}

export function playNotificationSound(
  getContext: () => AudioContext | null = () => {
    sharedContext ??= createAudioContext();
    return sharedContext;
  },
): void {
  const context = getContext();
  if (context === null) return;
  try {
    if (context.state === "suspended") {
      void context.resume().catch(() => undefined);
    }
    const startAt = context.currentTime;
    for (const [index, frequency] of CHIME_NOTES_HZ.entries()) {
      const noteStart = startAt + index * CHIME_NOTE_GAP_SECONDS;
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.type = "sine";
      oscillator.frequency.setValueAtTime(frequency, noteStart);
      gain.gain.setValueAtTime(0.0001, noteStart);
      gain.gain.exponentialRampToValueAtTime(
        CHIME_PEAK_GAIN,
        noteStart + 0.015,
      );
      gain.gain.exponentialRampToValueAtTime(
        0.0001,
        noteStart + CHIME_NOTE_LENGTH_SECONDS,
      );
      oscillator.connect(gain);
      gain.connect(context.destination);
      oscillator.start(noteStart);
      oscillator.stop(noteStart + CHIME_NOTE_LENGTH_SECONDS);
    }
  } catch {
    return;
  }
}
