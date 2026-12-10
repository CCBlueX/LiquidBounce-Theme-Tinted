<script lang="ts">
  /**
   * @agent claude-opus-5-5
   * @agent gemini-4-neon
   */
  import { play } from "../sound";

  // One component for both shapes: `value` for a single knob, `from`/`to` for a range
  let {
    min,
    max,
    step = 1,
    value,
    from,
    to,
    stops,
    label,
    onchange,
  }: {
    min: number;
    max: number;
    step?: number;
    value?: number;
    from?: number;
    to?: number;
    /** Optional piecewise [fraction (0..1), value] control points for non-linear scales. */
    stops?: [number, number][];
    label: string;
    onchange?: (value: number | { from: number; to: number }) => void;
  } = $props();

  const isRange = $derived(from !== undefined && to !== undefined);
  // Stored values can sit outside the range (configs from older clients); the knobs stay on the track
  function pct(v: number): number {
    if (stops && stops.length >= 2) {
      if (v <= stops[0][1]) return stops[0][0] * 100;
      for (let i = 1; i < stops.length; i++) {
        const [p0, v0] = stops[i - 1];
        const [p1, v1] = stops[i];
        if (v <= v1) {
          const t = v1 === v0 ? 0 : (v - v0) / (v1 - v0);
          return Math.min(100, Math.max(0, (p0 + t * (p1 - p0)) * 100));
        }
      }
      return stops[stops.length - 1][0] * 100;
    }
    return Math.min(100, Math.max(0, ((v - min) / (max - min)) * 100));
  }
  let track: HTMLDivElement;
  let dragging: "single" | "from" | "to" | null = $state(null);

  function snap(raw: number) {
    const stepped = Math.round((raw - min) / step) * step + min;
    return Math.min(max, Math.max(min, Number(stepped.toFixed(4))));
  }

  function emit(knob: "single" | "from" | "to", next: number) {
    if (knob === "single") {
      if (next !== value) play("tap");
      onchange?.(next);
    } else {
      const range = knob === "from" ? { from: Math.min(next, to!), to: to! } : { from: from!, to: Math.max(next, from!) };
      if (range.from !== from || range.to !== to) play("tap");
      onchange?.(range);
    }
  }

  function valueAt(clientX: number) {
    const box = track.getBoundingClientRect();
    const f = Math.min(1, Math.max(0, (clientX - box.left) / box.width));
    if (stops && stops.length >= 2) {
      if (f <= stops[0][0]) return snap(stops[0][1]);
      for (let i = 1; i < stops.length; i++) {
        const [p0, v0] = stops[i - 1];
        const [p1, v1] = stops[i];
        if (f <= p1) {
          const t = p1 === p0 ? 0 : (f - p0) / (p1 - p0);
          return snap(v0 + t * (v1 - v0));
        }
      }
      return snap(stops[stops.length - 1][1]);
    }
    return snap(min + f * (max - min));
  }

  function down(event: PointerEvent) {
    const v = valueAt(event.clientX);
    dragging = isRange ? (Math.abs(v - from!) <= Math.abs(v - to!) ? "from" : "to") : "single";
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    emit(dragging, v);
  }

  function move(event: PointerEvent) {
    if (dragging) emit(dragging, valueAt(event.clientX));
  }

  function key(knob: "single" | "from" | "to", event: KeyboardEvent) {
    const current = knob === "single" ? value! : knob === "from" ? from! : to!;
    const delta = { ArrowRight: step, ArrowUp: step, ArrowLeft: -step, ArrowDown: -step, PageUp: step * 10, PageDown: -step * 10 }[
      event.key
    ];
    if (delta === undefined) return;
    event.preventDefault();
    emit(knob, snap(current + delta));
  }
</script>

<div
  class="slider"
  class:dragging
  bind:this={track}
  onpointerdown={down}
  onpointermove={move}
  onpointerup={() => (dragging = null)}
  role="presentation"
>
  <div class="track"></div>
  {#if isRange}
    <div class="fill" style:left="{pct(from!)}%" style:width="{pct(to!) - pct(from!)}%"></div>
    {#each [["from", from!], ["to", to!]] as const as [knob, v] (knob)}
      <div
        class="knob"
        style:left="{pct(v)}%"
        role="slider"
        tabindex="0"
        aria-label="{label} {knob === 'from' ? 'minimum' : 'maximum'}"
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={v}
        onkeydown={(event) => key(knob, event)}
      ></div>
    {/each}
  {:else}
    <div class="fill" style:width="{pct(value!)}%"></div>
    <div
      class="knob"
      style:left="{pct(value!)}%"
      role="slider"
      tabindex="0"
      aria-label={label}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={value}
      onkeydown={(event) => key("single", event)}
    ></div>
  {/if}
</div>

<style>
  .slider { position: relative; height: 24px; display: flex; align-items: center; touch-action: none; }
  .track { position: absolute; left: 0; right: 0; height: 4px; border-radius: 2px; background: var(--fill-3); }
  .fill { position: absolute; left: 0; height: 4px; border-radius: 2px; background: var(--accent); }
  /* A 24px hit area around a 16px knob */
  .knob {
    position: absolute;
    width: 24px;
    height: 24px;
    margin-left: -12px;
    border-radius: 12px;
    display: grid;
    place-items: center;
    transition: transform var(--t-press) var(--ease);
  }
  .knob::after {
    content: "";
    width: 16px;
    height: 16px;
    border-radius: 8px;
    background: #fff;
    box-shadow: 0 1px 4px rgb(0 0 0 / 0.35), 0 0 0 0.5px rgb(0 0 0 / 0.1);
  }
  .dragging .knob:hover,
  .knob:active { transform: scale(1.12); }
</style>
