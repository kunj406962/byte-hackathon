// Short synthesised cues, no asset files. Nothing sounds before the first gesture, and every cue has
// a minimum gap so a busy swarm never becomes noise.
import type { Settings } from "@/app/contracts"
import type { SimulationEvent, SpeciesId } from "@/core/types"

interface Voice {
  from: number
  to: number
  seconds: number
  type: OscillatorType
  /** Shortest time between two of these, in seconds. */
  gap: number
  level: number
  bus: "effects" | "interface"
}

const effect = (
  from: number,
  to: number,
  seconds: number,
  type: OscillatorType,
  gap: number,
  level = 0.1,
): Voice => ({ from, to, seconds, type, gap, level, bus: "effects" })
const ui = (
  from: number,
  to: number,
  seconds: number,
  type: OscillatorType = "sine",
  level = 0.08,
): Voice => ({ from, to, seconds, type, gap: 0.04, level, bus: "interface" })

const VOICES = {
  feed: effect(880, 1320, 0.06, "sine", 0.16, 0.05),
  birth: effect(420, 640, 0.14, "triangle", 0.22, 0.08),
  death: effect(220, 90, 0.18, "sawtooth", 0.18, 0.06),
  ability: effect(330, 990, 0.3, "triangle", 0.1),
  threat: effect(240, 170, 0.35, "triangle", 0.8, 0.07),
  discovery: effect(520, 1560, 0.55, "sine", 0.6),
  hazard: effect(150, 95, 0.6, "sine", 1.5, 0.14),
  victory: effect(523, 1046, 0.7, "triangle", 1, 0.12),
  defeat: effect(300, 110, 0.8, "triangle", 1),
  tap: ui(620, 700, 0.04),
  select: ui(520, 820, 0.09, "triangle"),
  start: ui(260, 780, 0.35, "triangle"),
  count: ui(440, 440, 0.09, "square", 0.04),
  denied: ui(170, 140, 0.12, "square", 0.05),
} satisfies Record<string, Voice>

export type Cue = keyof typeof VOICES

/**
 * The only place a cue becomes sound. To use licensed recordings, decode one file per cue and start
 * an AudioBufferSourceNode into `out` here; volumes, muting and rate limits stay as they are.
 */
function sound(context: AudioContext, out: AudioNode, voice: Voice) {
  const now = context.currentTime
  const oscillator = context.createOscillator()
  oscillator.type = voice.type
  oscillator.frequency.setValueAtTime(voice.from, now)
  oscillator.frequency.exponentialRampToValueAtTime(
    voice.to,
    now + voice.seconds,
  )
  oscillator.connect(out)
  oscillator.start(now)
  oscillator.stop(now + voice.seconds + 0.02)
}

export function createSound(getSettings: () => Settings) {
  let context: AudioContext | null = null
  const last = new Map<Cue, number>()

  const unlock = () => {
    if (typeof AudioContext === "undefined") return
    context ??= new AudioContext()
    if (context.state === "suspended") void context.resume()
  }
  for (const gesture of ["pointerdown", "keydown"])
    window.addEventListener(gesture, unlock, { capture: true })

  /** `distance` runs from 0, close, to 1, far away. */
  const play = (cue: Cue, distance = 0) => {
    const settings = getSettings()
    if (!context || settings.muted) return
    const voice: Voice = VOICES[cue]
    const bus =
      voice.bus === "effects"
        ? settings.effectsVolume
        : settings.interfaceVolume
    const level =
      settings.masterVolume * bus * voice.level * (1 - 0.75 * distance)
    const now = context.currentTime
    if (level < 0.001 || now - (last.get(cue) ?? -Infinity) < voice.gap) return
    last.set(cue, now)
    const gain = context.createGain()
    gain.gain.setValueAtTime(0.0001, now)
    gain.gain.exponentialRampToValueAtTime(level, now + 0.012)
    gain.gain.exponentialRampToValueAtTime(0.0001, now + voice.seconds)
    gain.connect(context.destination)
    sound(context, gain, voice)
  }

  return {
    play,
    /** The latest world events as the followed colony hears them: one cue per kind per update. */
    events(
      events: readonly SimulationEvent[],
      viewerId: SpeciesId | null,
      distance = 0,
    ) {
      const heard = new Set<Cue>()
      for (const event of events) {
        if (event.type === "environment") {
          if (event.kind !== "bloom") heard.add("hazard")
          continue
        }
        if (event.type === "surge") {
          heard.add("start")
          continue
        }
        const mine = event.speciesId === viewerId
        if (event.type === "ability") heard.add(mine ? "ability" : "threat")
        else if (!mine) continue
        else if (event.type === "discovery" || event.type === "branch")
          heard.add("discovery")
        else if (event.type === "prize") heard.add("discovery")
        else if (event.type !== "hotspot") heard.add(event.type)
      }
      for (const cue of heard) play(cue, distance)
    },
  }
}

export type Sound = ReturnType<typeof createSound>
