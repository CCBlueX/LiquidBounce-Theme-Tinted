<script lang="ts">
  /** @agent gemini-4-neon */
  import { tick } from "svelte";
  import { SvelteSet } from "svelte/reactivity";
  import type { InventoryLayout, InventoryLayoutValue, LayoutLimit, LayoutSlot } from "../../../lib/api/types";
  import { expand } from "../../../lib/motion";
  import { play } from "../../../lib/sound";
  import ItemIcon from "../../../lib/ui/ItemIcon.svelte";
  import Slider from "../../../lib/ui/Slider.svelte";
  import Switch from "../../../lib/ui/Switch.svelte";
  import { idName } from "../tree";
  import { buildCatalog, loadCatalog, type RegistryCatalog } from "./registry";
  import RegistryList from "./RegistryList.svelte";
  import RegistryPicker from "./RegistryPicker.svelte";

  // Hotbar slot priority bar (Offhand + Slots 1..9) and stack-count Limits editor for InventoryCleaner's Layout.
  let {
    node,
    key,
    onchange,
  }: { node: InventoryLayoutValue; key: string; onchange: (value: InventoryLayout, delay?: number) => void } = $props();

  const MAX_LIMIT = 36 * 64;
  const LIMIT_STOPS: [number, number][] = [
    [0, 0],
    [0.3, 16],
    [0.5, 128],
    [0.75, 320],
    [1, MAX_LIMIT],
  ];

  let loadedCatalog = $state<RegistryCatalog>();
  $effect(() => {
    let live = true;
    const declared = node.groups;
    loadCatalog("item", declared).then(
      (loaded) => live && (loadedCatalog = loaded),
      () => {},
    );
    return () => {
      live = false;
    };
  });

  const catalog = $derived(loadedCatalog ?? buildCatalog("item", {}, {}, node.groups));
  const hotbar = $derived(node.value.hotbar);
  const limits = $derived(node.value.limits);

  let selectedSlot = $state<number | null>(null);
  let barEl = $state<HTMLDivElement>();
  let limitsEl = $state<HTMLDivElement>();
  const expandedLimits = new SvelteSet<number>();
  let initializedLimits = false;
  $effect(() => {
    if (initializedLimits) return;
    initializedLimits = true;
    limits.forEach((limit, index) => {
      if (limit.items.length === 0) expandedLimits.add(index);
    });
  });

  const slotLabel = (index: number) => (index === 0 ? "Offhand" : `Slot ${index}`);

  function initials(name: string): string {
    const words = name.split(/\s+/).filter(Boolean);
    return (words.length > 1 ? words[0][0] + words[1][0] : name.slice(0, 2)).toUpperCase().slice(0, 2);
  }

  function emit(next: InventoryLayout, delay = 0) {
    onchange(next, delay);
  }

  function updateSlot(index: number, slot: LayoutSlot) {
    emit({
      hotbar: hotbar.map((entry, i) => (i === index ? slot : entry)),
      limits,
    });
  }

  function toggleSlot(index: number) {
    play("tap");
    selectedSlot = selectedSlot === index ? null : index;
  }

  function slotKey(event: KeyboardEvent, index: number) {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight" && event.key !== "Home" && event.key !== "End") return;
    event.preventDefault();
    const next =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? hotbar.length - 1
          : Math.max(0, Math.min(hotbar.length - 1, index + (event.key === "ArrowRight" ? 1 : -1)));
    barEl?.querySelector<HTMLElement>(`[data-slot="${next}"]`)?.focus();
  }

  function addLimit() {
    play("tap");
    const nextIndex = limits.length;
    expandedLimits.add(nextIndex);
    emit({ hotbar, limits: [...limits, { count: 64, items: [] }] });
  }

  function updateLimit(index: number, limit: LayoutLimit, delay = 0) {
    emit(
      {
        hotbar,
        limits: limits.map((entry, i) => (i === index ? limit : entry)),
      },
      delay,
    );
  }

  async function removeLimit(index: number) {
    play("tap");
    const shifted = [...expandedLimits]
      .filter((i) => i !== index)
      .map((i) => (i > index ? i - 1 : i));
    expandedLimits.clear();
    for (const i of shifted) expandedLimits.add(i);
    emit({ hotbar, limits: limits.filter((_, i) => i !== index) });
    await tick();
    const remaining = [...(limitsEl?.querySelectorAll<HTMLButtonElement>("[data-remove]") ?? [])];
    (remaining[Math.min(index, remaining.length - 1)] ?? limitsEl?.querySelector<HTMLButtonElement>("[data-add-limit]"))?.focus();
  }

  function toggleLimit(index: number) {
    play("tap");
    if (expandedLimits.has(index)) expandedLimits.delete(index);
    else expandedLimits.add(index);
  }

  function commitCount(index: number, limit: LayoutLimit, input: HTMLInputElement) {
    const parsed = Math.round(Number(input.value));
    if (input.value.trim() === "" || !Number.isFinite(parsed)) {
      input.value = String(limit.count);
      play("error");
      return;
    }
    const clamped = Math.min(MAX_LIMIT, Math.max(0, parsed));
    input.value = String(clamped);
    if (clamped !== limit.count) updateLimit(index, { ...limit, count: clamped });
  }

  function limitSummary(limit: LayoutLimit): string {
    if (!limit.items.length) return "Choose items";
    return limit.items.map((id) => catalog.byValue.get(id)?.name ?? idName(id)).join(", ");
  }

  function slotDescription(slot: LayoutSlot, index: number): string {
    if (slot.ignored) return `${slotLabel(index)}, ignored`;
    if (!slot.items.length) return `${slotLabel(index)}, empty`;
    const names = slot.items.map((id) => catalog.byValue.get(id)?.name ?? idName(id));
    return `${slotLabel(index)}: ${names.join(", ")}`;
  }
</script>

<div class="layout" data-key={key} data-type={node.valueType}>
  <div class="cg-row stack">
    <span class="cg-label" id="hotbar-{key}">Hotbar</span>
    <span class="cg-val t-footnote">{selectedSlot !== null ? slotLabel(selectedSlot) : "Select a slot"}</span>
    <div class="cg-full bar" role="group" aria-labelledby="hotbar-{key}" bind:this={barEl}>
      {#each hotbar as slot, index (index)}
        {@const first = slot.items[0]}
        {@const entry = first ? catalog.byValue.get(first) : undefined}
        {@const active = selectedSlot === index}
        {#if index === 1}<span class="sep" aria-hidden="true"></span>{/if}
        <button
          class="slot"
          class:active
          class:ignored={slot.ignored}
          data-slot={index}
          title={slotDescription(slot, index)}
          aria-label={slotDescription(slot, index)}
          aria-pressed={active}
          onclick={() => toggleSlot(index)}
          onkeydown={(event) => slotKey(event, index)}
        >
          {#if slot.ignored}
            <span class="ignored-mark" aria-hidden="true">—</span>
          {:else if first}
            <ItemIcon
              id={entry?.iconId ?? first}
              size={20}
              kind={entry?.iconKind ?? "item"}
              grayscale={!!entry?.group}
              fallback
              initials={initials(entry?.name ?? first)}
            />
            {#if slot.items.length > 1}<span class="more" aria-hidden="true"></span>{/if}
          {:else}
            <span class="slot-num num" aria-hidden="true">{index === 0 ? "O" : index}</span>
          {/if}
        </button>
      {/each}
    </div>
  </div>

  {#if selectedSlot !== null && hotbar[selectedSlot]}
    {@const index = selectedSlot}
    {@const slot = hotbar[index]}
    <div class="cg-inset slot-detail" transition:expand>
      <div class="cg-row">
        <span class="cg-label">{slotLabel(index)}</span>
        <span class="cg-hint">Ignore</span>
        <Switch
          checked={slot.ignored}
          label="Ignore {slotLabel(index)}"
          small
          onchange={(ignored) => updateSlot(index, { ...slot, ignored })}
        />
      </div>
      {#if !slot.ignored}
        <div class="cg-row stack">
          <span class="cg-label">Priority</span>
          <span class="cg-val t-footnote">{slot.items.length === 1 ? "1 item" : `${slot.items.length} items`}</span>
          <RegistryPicker
            registryName="item"
            label="{slotLabel(index)} items"
            selected={slot.items}
            groups={node.groups}
            sortable
            {catalog}
            onchange={(items) => updateSlot(index, { ...slot, items })}
          />
          <div class="cg-full">
            <RegistryList
              list={slot.items}
              registryName="item"
              label="{slotLabel(index)} items"
              groups={node.groups}
              sortable
              {catalog}
              onchange={(items) => updateSlot(index, { ...slot, items })}
            />
          </div>
        </div>
      {/if}
    </div>
  {/if}

  <div class="limits" bind:this={limitsEl}>
    <div class="cg-row">
      <span class="cg-label">Limits</span>
      <span class="cg-val t-footnote">{limits.length === 0 ? "None" : limits.length === 1 ? "1 limit" : `${limits.length} limits`}</span>
      <button class="cg-pill quiet" data-add-limit onclick={addLimit}>Add</button>
    </div>

    {#if limits.length}
      <div class="cg-inset limit-list">
        {#each limits as limit, index (index)}
          {@const open = expandedLimits.has(index)}
          {@const first = limit.items[0]}
          {@const entry = first ? catalog.byValue.get(first) : undefined}
          <div class="limit-item">
            <div class="cg-row stack limit-row">
              <button
                class="limit-opener"
                aria-expanded={open}
                onclick={() => toggleLimit(index)}
                title={limitSummary(limit)}
              >
                {#if first}
                  <ItemIcon
                    id={entry?.iconId ?? first}
                    size={16}
                    kind={entry?.iconKind ?? "item"}
                    grayscale={!!entry?.group}
                    fallback
                    initials={initials(entry?.name ?? first)}
                  />
                {/if}
                <span class="limit-name" class:empty={!limit.items.length}>{limitSummary(limit)}</span>
                <span class="chev" class:open aria-hidden="true">›</span>
              </button>
              <input
                class="cg-field count"
                type="number"
                min={0}
                max={MAX_LIMIT}
                step={1}
                value={limit.count}
                aria-label="{limitSummary(limit)} maximum count"
                onchange={(event) => commitCount(index, limit, event.currentTarget)}
              />
              <button
                class="remove"
                data-remove
                aria-label="Remove {limitSummary(limit)} limit"
                onclick={() => removeLimit(index)}>×</button
              >
              <div class="cg-full">
                <Slider
                  min={0}
                  max={MAX_LIMIT}
                  step={1}
                  stops={LIMIT_STOPS}
                  value={limit.count}
                  label="{limitSummary(limit)} limit"
                  onchange={(value) => updateLimit(index, { ...limit, count: value as number }, 150)}
                />
              </div>
            </div>

            {#if open}
              <div class="limit-items" transition:expand>
                <div class="limit-items-head">
                  <span class="t-footnote l2">Items</span>
                  <RegistryPicker
                    registryName="item"
                    label="Limit items"
                    selected={limit.items}
                    groups={node.groups}
                    {catalog}
                    onchange={(items) => updateLimit(index, { ...limit, items })}
                  />
                </div>
                <RegistryList
                  list={limit.items}
                  registryName="item"
                  label="Limit items"
                  groups={node.groups}
                  {catalog}
                  onchange={(items) => updateLimit(index, { ...limit, items })}
                />
              </div>
            {/if}
          </div>
        {/each}
      </div>
    {/if}
  </div>
</div>

<style>
  .bar {
    display: grid;
    grid-template-columns: 1fr 4px repeat(9, 1fr);
    align-items: center;
    gap: 3px;
    margin-top: 6px;
  }
  .sep {
    justify-self: center;
    width: 1px;
    height: 16px;
    background: var(--line);
  }
  .slot {
    position: relative;
    aspect-ratio: 1;
    min-width: 0;
    display: grid;
    place-items: center;
    border-radius: 6px;
    background: var(--fill);
    box-shadow: inset 0 0 0 0.5px var(--line);
    transition: background-color var(--t-hover) ease, box-shadow var(--t-hover) ease;
  }
  .slot:hover { background: var(--fill-2); }
  .slot.active { background: var(--accent-tint); box-shadow: inset 0 0 0 1.5px var(--accent); }
  .slot.ignored {
    background: repeating-linear-gradient(
      -45deg,
      rgb(255 255 255 / 0.04) 0 3px,
      transparent 3px 6px
    );
  }
  .slot.ignored.active { box-shadow: inset 0 0 0 1.5px var(--accent); }
  .slot :global(.initial) { background: transparent; }
  .slot-num { font-size: 10px; font-weight: 600; color: var(--label-3); }
  .ignored-mark { font-size: 11px; color: var(--label-3); }
  .more {
    position: absolute;
    right: 2px;
    bottom: 2px;
    width: 4px;
    height: 4px;
    border-radius: 2px;
    background: var(--accent);
    pointer-events: none;
  }

  .slot-detail { margin-top: 4px; }
  .limits { position: relative; }
  .limits::before {
    content: "";
    position: absolute;
    top: 0;
    left: 12px;
    right: 0;
    height: 0.5px;
    background: rgb(255 255 255 / 0.1);
    pointer-events: none;
  }
  .limit-list { margin-top: 2px; }
  .limit-row { gap: 6px; align-items: center; }
  .limit-opener {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 6px;
    text-align: left;
    min-height: 24px;
  }
  .limit-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 500; }
  .limit-name.empty { color: var(--label-3); font-weight: 400; }
  .chev { color: var(--label-3); font-size: 16px; line-height: 1; transition: transform var(--t-pop) var(--ease); }
  .chev.open { transform: rotate(90deg); }
  .count { width: 56px; flex: none; }
  .remove {
    flex: none;
    width: 22px;
    height: 22px;
    border-radius: 11px;
    display: grid;
    place-items: center;
    font-size: 14px;
    line-height: 1;
    color: var(--label-2);
  }
  .remove:hover { background: var(--fill-2); color: var(--label); }
  .limit-items { padding: 0 10px 8px; }
  .limit-items-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 2px; }
</style>
