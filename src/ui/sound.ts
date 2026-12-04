// Tiny synthesized cues (Web Audio, no asset files). Silent until the player unmutes, and each cue
// is rate-limited so a busy swarm never turns into noise.
import type { SimulationEvent } from "@/core/types"

type Cue = "feed" | "birth" | "death" | "ability" | "denied" | "victory"

const VOICES: Record<
  Cue,
  {
    freq: number
    to: number
    seconds: number
    type: OscillatorType
    gap: number
  }
> = {
  feed: { freq: 880, to: 1320, seconds: 0.06, type: "sine", gap: 0.12 },
  birth: { freq: 420, to: 640, seconds: 0.14, type: "triangle", gap: 0.2 },
  death: { freq: 220, to: 90, seconds: 0.18, type: "sawtooth", gap: 0.15 },
  ability: { freq: 330, to: 990, seconds: 0.3, type: "triangle", gap: 0 },
  denied: { freq: 160, to: 140, seconds: 0.12, type: "square", gap: 0 },
  victory: { freq: 523, to: 1046, seconds: 0.7, type: "triangle", gap: 0 },
}

export function createSound() {
  let context: AudioContext | null = null
  let muted = true
  const last: Partial<Record<Cue, number>> = {}

  const play = (cue: Cue) => {
    if (muted) return
    context ??= new AudioContext()
    const voice = VOICES[cue]
    const now = context.currentTime
    if (now - (last[cue] ?? -1) < voice.gap) return
    last[cue] = now
    const osc = context.createOscillator()
    const gain = context.createGain()
    osc.type = voice.type
    osc.frequency.setValueAtTime(voice.freq, now)
    osc.frequency.exponentialRampToValueAtTime(voice.to, now + voice.seconds)
    gain.gain.setValueAtTime(0.0001, now)
    gain.gain.exponentialRampToValueAtTime(0.06, now + 0.01)
    gain.gain.exponentialRampToValueAtTime(0.0001, now + voice.seconds)
    osc.connect(gain).connect(context.destination)
    osc.start(now)
    osc.stop(now + voice.seconds + 0.02)
  }

  return {
    play,
    get muted() {
      return muted
    },
    toggle() {
      muted = !muted
      if (!muted) play("ability")
      return muted
    },
    /** One cue per kind per update, for the player's own colony only. */
    events(events: readonly SimulationEvent[]) {
      const mine = events.filter((e) => e.speciesId === "player")
      if (mine.some((e) => e.type === "death")) play("death")
      else if (mine.some((e) => e.type === "birth")) play("birth")
      else if (mine.some((e) => e.type === "feed")) play("feed")
    },
  }
}

export type Sound = ReturnType<typeof createSound>
