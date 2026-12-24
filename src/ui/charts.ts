// Line charts as stretched SVG with HTML labels, so lines stay thin and text stays readable at any
// width. Hovering or dragging reads out every series at one moment.
import { html } from "@inglorious/web"
import { nothing, svg } from "lit-html"

import { clock } from "./text"

export interface Series {
  name: string
  color: string
  /** Drawn heavier and labelled first. */
  strong: boolean
  values: readonly number[]
}

const HEIGHT = 170
const LABEL_GAP = 15 / HEIGHT
const DIRECT_LABELS = 4

const niceMax = (max: number) => {
  const step = [5, 10, 20, 25, 50, 100, 200, 250, 500].find((s) => max / s <= 4)
  return Math.max(4, Math.ceil(max / (step ?? 1000)) * (step ?? 1000))
}

/** `times` in seconds; every series has one value per time. */
export function lineChart(options: {
  title: string
  unit: string
  times: readonly number[]
  series: readonly Series[]
  marks?: readonly { time: number; label: string }[]
}) {
  const { times, series, title, unit } = options
  if (times.length < 2)
    return html`<figure class="chart">
      <figcaption>${title}</figcaption>
      <p class="empty">The graph starts after a few seconds of play.</p>
    </figure>`
  const start = times[0]!
  const span = times.at(-1)! - start || 1
  const top = niceMax(Math.max(1, ...series.flatMap((s) => s.values)))
  const x = (time: number) => ((time - start) / span) * 100
  const y = (value: number) => 100 - (value / top) * 100
  const path = (values: readonly number[]) =>
    values
      .map(
        (v, i) =>
          `${i ? "L" : "M"}${x(times[i]!).toFixed(2)} ${y(v).toFixed(2)}`,
      )
      .join("")
  const direct = series.length <= DIRECT_LABELS
  // End labels, pushed apart so neighbours never overlap.
  const labels = direct
    ? series
        .map((s) => ({ ...s, at: y(s.values.at(-1) ?? 0) / 100 }))
        .sort((a, b) => a.at - b.at)
    : []
  for (let i = 1; i < labels.length; i++)
    labels[i]!.at = Math.max(labels[i]!.at, labels[i - 1]!.at + LABEL_GAP)
  const spill = (labels.at(-1)?.at ?? 0) - 1
  if (spill > 0) for (const label of labels) label.at -= spill

  const read = (event: PointerEvent) => {
    const plot = event.currentTarget as HTMLElement
    const box = plot.getBoundingClientRect()
    const time = start + ((event.clientX - box.left) / box.width) * span
    let index = 0
    for (let i = 1; i < times.length; i++)
      if (Math.abs(times[i]! - time) < Math.abs(times[index]! - time)) index = i
    const figure = plot.closest("figure")!
    const cursor = figure.querySelector<HTMLElement>(".chart-cursor")!
    cursor.hidden = false
    cursor.style.left = `${x(times[index]!)}%`
    figure.querySelector(".chart-readout")!.textContent =
      `${clock(times[index]!)}  ${series
        .map((s) => `${s.name} ${s.values[index]}`)
        .join(", ")}`
  }
  const clear = (event: PointerEvent) => {
    const figure = (event.currentTarget as HTMLElement).closest("figure")!
    figure.querySelector<HTMLElement>(".chart-cursor")!.hidden = true
    figure.querySelector(".chart-readout")!.textContent = unit
  }

  return html`
    <figure class="chart" style="--chart-h:${HEIGHT}px">
      <figcaption>
        <span>${title}</span
        ><span class="chart-readout" .textContent=${unit}></span>
      </figcaption>
      ${
        direct
          ? nothing
          : html`<ul class="chart-legend">
              ${series.map(
                (s) =>
                  html`<li>
                    <i class="swatch" style="--c:${s.color}"></i>${s.name}
                  </li>`,
              )}
            </ul>`
      }
      <div class="chart-frame ${direct ? "has-labels" : ""}">
        <span class="chart-y" aria-hidden="true">${top}</span>
        <div
          class="chart-plot"
          @pointermove=${read}
          @pointerdown=${read}
          @pointerleave=${clear}
        >
          <svg
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            role="img"
            aria-label="${title}. ${series
              .map((s) => `${s.name}: ${s.values[0]} to ${s.values.at(-1)}`)
              .join("; ")}"
          >
            <path class="chart-grid" d="M0 0H100M0 50H100M0 100H100" />
            ${(options.marks ?? []).map(
              (mark) =>
                svg`<path class="chart-mark" d="M${x(mark.time)} 0V100"><title>${mark.label}</title></path>`,
            )}
            ${[...series]
              .sort((a, b) => Number(a.strong) - Number(b.strong))
              .map(
                (s) =>
                  svg`<path class=${s.strong ? "line strong" : "line"} stroke=${s.color} d=${path(s.values)} />`,
              )}
          </svg>
          <i class="chart-cursor" hidden></i>
        </div>
        ${labels.map(
          (label) =>
            html`<span
              class="chart-label ${label.strong ? "strong" : ""}"
              aria-hidden="true"
              style="top:${label.at * 100}%"
              ><i class="swatch" style="--c:${label.color}"></i
              >${label.name}</span
            >`,
        )}
      </div>
      <div class="chart-x" aria-hidden="true">
        <span>${clock(start)}</span><span>${clock(start + span)}</span>
      </div>
    </figure>
  `
}
