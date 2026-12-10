<script lang="ts">
  /** @agent gemini-4-neon */
  import { onDestroy, tick } from "svelte";
  import { flip } from "svelte/animate";
  import type { MultiChooseValue } from "../../../lib/api/types";
  import { keepEscape } from "../../../lib/escape.svelte";
  import { easeOut, flipDuration } from "../../../lib/motion";
  import { DragReorder } from "../../../lib/reorder.svelte";
  import { play } from "../../../lib/sound";

  // Chip selector for MULTI_CHOOSE. Order-sensitive settings keep selected choices first in priority order and let
  // players reorder them by pointer drag or Alt+Arrow keys.
  let {
    node,
    key,
    label,
    onchange,
  }: { node: MultiChooseValue; key: string; label: string; onchange: (value: string[]) => void } = $props();

  const drag = new DragReorder();
  keepEscape(() => drag.active >= 0);

  let box = $state<HTMLDivElement>();
  let errorChoice = $state<string>();
  let errorTimer: number | undefined;
  let announcement = $state("");

  onDestroy(() => {
    drag.dispose();
    clearTimeout(errorTimer);
  });

  const choices = $derived(
    node.isOrderSensitive
      ? [...node.value, ...node.choices.filter((choice) => !node.value.includes(choice))]
      : node.choices,
  );

  function announce(text: string) {
    announcement = "";
    tick().then(() => (announcement = text));
  }

  function flashError(choice: string) {
    errorChoice = choice;
    clearTimeout(errorTimer);
    errorTimer = window.setTimeout(() => (errorChoice = undefined), 350);
  }

  function toggle(choice: string) {
    if (drag.consumeClick()) return;
    const on = node.value.includes(choice);
    if (on && node.value.length === 1 && !node.canBeNone) {
      play("error");
      flashError(choice);
      return;
    }
    play("tap");
    onchange(on ? node.value.filter((entry) => entry !== choice) : [...node.value, choice]);
  }

  function move(from: number, to: number, focus = false) {
    if (from === to || from < 0 || to < 0 || from >= node.value.length || to >= node.value.length) return;
    const next = [...node.value];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    play("tap");
    onchange(next);
    announce(`${moved}, position ${to + 1} of ${next.length}`);
    if (focus) {
      tick().then(() => box?.querySelector<HTMLElement>(`[data-choice="${CSS.escape(moved)}"]`)?.focus());
    }
  }

  function chipKey(event: KeyboardEvent, index: number) {
    if (!node.isOrderSensitive || index < 0 || !event.altKey) return;
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    move(index, index + (event.key === "ArrowLeft" ? -1 : 1), true);
  }
</script>

<div class="cg-row stack" data-key={key} data-type={node.valueType}>
  <span class="cg-label" id="label-{key}">{label}</span>
  <span class="cg-val t-footnote">
    {node.value.length} of {node.choices.length}{node.isOrderSensitive && node.value.length > 1 ? " · Drag or Alt ←→" : ""}
  </span>
  <div class="cg-full cg-chips chips" role="group" aria-labelledby="label-{key}" bind:this={box}>
    {#each choices as choice (choice)}
      {@const index = node.value.indexOf(choice)}
      {@const ordered = node.isOrderSensitive && index >= 0}
      {@const lifted = ordered && drag.active === index}
      <button
        class="cg-chip chip"
        class:on={index >= 0}
        class:draggable={ordered}
        class:lifted
        class:error={errorChoice === choice}
        data-choice={choice}
        data-drag-index={ordered ? index : undefined}
        data-drop={ordered && drag.dropIndex === index ? drag.dropSide : undefined}
        style:translate={lifted ? `${drag.dx}px ${drag.dy}px` : undefined}
        aria-pressed={index >= 0}
        aria-label={ordered ? `${choice}, position ${index + 1} of ${node.value.length}` : choice}
        aria-keyshortcuts={ordered ? "Alt+ArrowLeft Alt+ArrowRight" : undefined}
        animate:flip={{ duration: drag.active >= 0 ? 0 : flipDuration(180), easing: easeOut }}
        onclick={() => toggle(choice)}
        onkeydown={(event) => chipKey(event, index)}
        onpointerdown={ordered ? (event) => drag.down(event, index, box) : undefined}
        onpointermove={ordered ? (event) => drag.move(event) : undefined}
        onpointerup={ordered ? (event) => drag.up(event, move) : undefined}
        onpointercancel={ordered ? (event) => drag.cancel(event) : undefined}
        onlostpointercapture={ordered ? (event) => drag.cancel(event) : undefined}
      >
        {#if ordered}<span class="mark" aria-hidden="true">{index + 1}</span>{/if}
        <span class="ellipsis" title={choice}>{choice}</span>
      </button>
    {/each}
  </div>
  <span class="sr-only" role="status" aria-live="polite">{announcement}</span>
</div>

<style>
  .chips { margin-top: 6px; }
  .chip { position: relative; }
  .ellipsis { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
  .draggable { cursor: grab; touch-action: none; -webkit-user-select: none; user-select: none; }
  .lifted {
    z-index: 4;
    pointer-events: none;
    box-shadow: inset 0 0 0 1px var(--accent), 0 6px 18px rgb(0 0 0 / 0.35);
  }
  .error { box-shadow: inset 0 0 0 1px var(--negative); }
  .chip[data-drop]::after {
    content: "";
    position: absolute;
    top: 2px;
    bottom: 2px;
    width: 2px;
    border-radius: 1px;
    background: var(--accent);
    pointer-events: none;
  }
  .chip[data-drop="before"]::after { left: -3px; }
  .chip[data-drop="after"]::after { right: -3px; }
</style>
