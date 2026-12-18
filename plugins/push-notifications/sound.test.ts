import { describe, expect, it, vi } from "vitest";
import { playNotificationSound } from "./sound.js";

class FakeAudioParam {
  setValueAtTime = vi.fn();
  exponentialRampToValueAtTime = vi.fn();
}

class FakeOscillator {
  type = "";
  frequency = new FakeAudioParam();
  connect = vi.fn();
  start = vi.fn();
  stop = vi.fn();
}

class FakeGain {
  gain = new FakeAudioParam();
  connect = vi.fn();
}

function fakeAudioContext(state: AudioContextState = "running") {
  const oscillators: FakeOscillator[] = [];
  const gains: FakeGain[] = [];
  const context = {
    state,
    currentTime: 5,
    destination: {},
    resume: vi.fn(async () => {
      context.state = "running";
    }),
    createOscillator: vi.fn(() => {
      const oscillator = new FakeOscillator();
      oscillators.push(oscillator);
      return oscillator;
    }),
    createGain: vi.fn(() => {
      const gain = new FakeGain();
      gains.push(gain);
      return gain;
    }),
  };
  return {
    context,
    oscillators,
    gains,
    asAudioContext: context as unknown as AudioContext,
  };
}

describe("playNotificationSound", () => {
  it("schedules a two-note chime with an envelope", () => {
    const fake = fakeAudioContext();
    playNotificationSound(() => fake.asAudioContext);

    expect(fake.context.resume).not.toHaveBeenCalled();
    const [first, second] = fake.oscillators;
    const [firstGain, secondGain] = fake.gains;
    expect(fake.oscillators).toHaveLength(2);
    expect(fake.gains).toHaveLength(2);
    expect(first).toBeDefined();
    expect(second).toBeDefined();
    expect(firstGain).toBeDefined();
    expect(secondGain).toBeDefined();
    expect(fake.oscillators.map((oscillator) => oscillator.type)).toEqual([
      "sine",
      "sine",
    ]);
    expect(first!.frequency.setValueAtTime.mock.calls[0]?.[0]).toBe(880);
    expect(second!.frequency.setValueAtTime.mock.calls[0]?.[0]).toBe(1318.51);
    expect(first!.frequency.setValueAtTime.mock.calls[0]?.[1]).toBeCloseTo(5);
    expect(second!.frequency.setValueAtTime.mock.calls[0]?.[1]).toBeCloseTo(
      5.11,
    );
    expect(first!.start.mock.calls[0]?.[0]).toBeCloseTo(5);
    expect(second!.start.mock.calls[0]?.[0]).toBeCloseTo(5.11);
    expect(first!.stop.mock.calls[0]?.[0]).toBeCloseTo(5.36);
    expect(second!.stop.mock.calls[0]?.[0]).toBeCloseTo(5.47);
    const [firstPeak, firstSilence] =
      firstGain!.gain.exponentialRampToValueAtTime.mock.calls;
    const [secondPeak, secondSilence] =
      secondGain!.gain.exponentialRampToValueAtTime.mock.calls;
    expect(firstPeak?.[0]).toBe(0.18);
    expect(firstPeak?.[1]).toBeCloseTo(5.015);
    expect(firstSilence?.[0]).toBe(0.0001);
    expect(firstSilence?.[1]).toBeCloseTo(5.36);
    expect(secondPeak?.[0]).toBe(0.18);
    expect(secondPeak?.[1]).toBeCloseTo(5.125);
    expect(secondSilence?.[0]).toBe(0.0001);
    expect(secondSilence?.[1]).toBeCloseTo(5.47);
    expect(
      fake.oscillators.every((oscillator) =>
        oscillator.connect.mock.calls.every(([node]) =>
          fake.gains.includes(node),
        ),
      ),
    ).toBe(true);
    expect(
      fake.gains.every(
        (gain) =>
          gain.connect.mock.calls.length === 1 &&
          gain.connect.mock.calls[0]?.[0] === fake.context.destination,
      ),
    ).toBe(true);
  });

  it("resumes a suspended audio context", () => {
    const fake = fakeAudioContext("suspended");
    playNotificationSound(() => fake.asAudioContext);
    expect(fake.context.resume).toHaveBeenCalledOnce();
  });

  it("stays silent when audio output is unavailable or fails", () => {
    expect(() => playNotificationSound(() => null)).not.toThrow();

    const failing = {
      state: "running",
      currentTime: 0,
      destination: {},
      createOscillator: vi.fn(() => {
        throw new Error("No audio device");
      }),
      createGain: vi.fn(),
    } as unknown as AudioContext;
    expect(() => playNotificationSound(() => failing)).not.toThrow();
  });
});
