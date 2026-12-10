<script lang="ts">
  /**
   * @agent claude-opus-5-5
   * @agent gemini-4-neon
   */
  import { onDestroy, tick } from "svelte";
  import { flip } from "svelte/animate";
  import type { GroupChoice } from "../../../lib/api/types";
  import { keepEscape } from "../../../lib/escape.svelte";
  import { easeOut, expand, flipDuration } from "../../../lib/motion";
  import { DragReorder } from "../../../lib/reorder.svelte";
  import { play } from "../../../lib/sound";
  import ConfirmPopover from "../../../lib/ui/ConfirmPopover.svelte";
  import ItemIcon from "../../../lib/ui/ItemIcon.svelte";
  import {
    buildCatalog,
    groupSelectedValues,
    iconKind,
    loadCatalog,
    reorderGroupMembers,
    reorderSelectedRows,
    tickedMembers,
    toggleEntry,
    toggleGroupMembers,
    type CatalogItem,
    type RegistryCatalog,
  } from "./registry";

  // Entries of a registry list: art-backed registries (items, blocks, effects, entities) as a compact grid of tiles,
  // other registries as name chips. Grouped selections collapse into one tile/chip whose inline swatch tray opens on
  // click; sortable lists reorder by pointer drag or Alt+Arrow keys.
  let {
    list,
    registryName,
    label,
    groups = [],
    sortable = false,
    catalog: externalCatalog,
    onchange,
  }: {
    list: string[];
    registryName: string;
    label: string;
    groups?: GroupChoice[];
    sortable?: boolean;
    catalog?: RegistryCatalog;
    onchange: (list: string[]) => void;
  } = $props();

  const FILTER_FROM = 12;
  const ROWS = 2;

  const defaultKind = $derived(iconKind(registryName));
  const tiles = $derived(defaultKind !== undefined || groups.length > 0);

  let loadedCatalog = $state<RegistryCatalog>();
  $effect(() => {
    if (externalCatalog) return;
    let live = true;
    const name = registryName;
    const declared = groups;
    loadCatalog(name, declared).then(
      (loaded) => live && (loadedCatalog = loaded),
      () => {},
    );
    return () => {
      live = false;
    };
  });

  const activeCatalog = $derived(externalCatalog ?? loadedCatalog ?? buildCatalog(registryName, {}, {}, groups));
  const rowMap = $derived(groupSelectedValues(list, activeCatalog));
  const allRows = $derived([...rowMap.keys()]);

  let query = $state("");
  let filter = $state<HTMLInputElement>();
  let expandedGroup = $state<string>();
  let hoveredSwatch = $state<string>();
  let announcement = $state("");

  const drag = new DragReorder();
  const swatchDrag = new DragReorder();
  keepEscape(() => drag.active >= 0 || swatchDrag.active >= 0 || (!!query && document.activeElement === filter));
  onDestroy(() => {
    drag.dispose();
    swatchDrag.dispose();
  });

  const filterable = $derived(allRows.length >= FILTER_FROM);
  const queryActive = $derived(filterable && query.trim() !== "");
  const matches = $derived.by(() => {
    const q = filterable ? query.trim().toLowerCase() : "";
    if (!q) return allRows;
    return allRows.filter(
      (row) =>
        row.name.toLowerCase().includes(q) ||
        row.value.toLowerCase().includes(q) ||
        (row.members?.some((member) => member.name.toLowerCase().includes(q) || member.value.toLowerCase().includes(q)) ??
          false),
    );
  });

  let expanded = $state(false);
  const open = $derived(expanded || queryActive);
  const canDragRows = $derived(sortable && !queryActive && matches.length > 1);

  const openGroup = $derived(
    expandedGroup ? allRows.find((row) => row.value === expandedGroup && !!row.members?.length) : undefined,
  );
  const openTicked = $derived(openGroup ? tickedMembers(openGroup, list) : []);
  const openSwatches = $derived.by(() => {
    if (!openGroup?.members) return [];
    const tickedSet = new Set(openTicked);
    return [...openTicked, ...openGroup.members.filter((member) => !tickedSet.has(member))];
  });

  // How many entries fit in the collapsed rows, measured, since chips have different widths; entries change size
  // when names or fonts arrive, so every entry is observed
  let box = $state<HTMLDivElement>();
  let swatchBox = $state<HTMLDivElement>();
  let layout = $state(0);
  let fits = $state(Infinity);
  $effect(() => {
    void matches;
    if (!box) return;
    const observer = new ResizeObserver(() => layout++);
    observer.observe(box);
    for (const child of box.children) observer.observe(child);
    return () => observer.disconnect();
  });
  $effect(() => {
    void layout;
    void matches;
    if (open || !box) {
      fits = Infinity;
      return;
    }
    const items = [...box.children] as HTMLElement[];
    const rowTops = [...new Set(items.map((item) => item.offsetTop))].sort((a, b) => a - b);
    const limit = rowTops[ROWS];
    fits = limit === undefined ? Infinity : items.filter((item) => item.offsetTop < limit).length;
  });
  const hiddenCount = $derived(Number.isFinite(fits) ? Math.max(0, matches.length - fits) : 0);

  // One tab stop for the whole list; arrow keys move between entries
  let current = $state(0);
  const reachable = $derived(Math.min(matches.length, Number.isFinite(fits) ? fits : matches.length));
  const stop = $derived(Math.min(current, Math.max(0, reachable - 1)));
  let shown = $state(-1);

  function announce(text: string) {
    announcement = "";
    tick().then(() => (announcement = text));
  }

  function items(): HTMLElement[] {
    return [...(box?.querySelectorAll<HTMLElement>("[data-entry]") ?? [])].slice(0, reachable);
  }

  function focusAt(index: number) {
    current = index;
    tick().then(() => items()[index]?.focus());
  }

  function removeRow(index: number) {
    const entry = matches[index];
    if (!entry) return;
    play("tap");
    const raw = rowMap.get(entry);
    if (entry.members?.length) {
      onchange(toggleEntry(list, entry, false, activeCatalog, sortable));
    } else if (raw?.length) {
      const drop = new Set(raw);
      onchange(list.filter((id) => !drop.has(id)));
    } else {
      onchange(list.filter((id) => id !== entry.value));
    }
    if (expandedGroup === entry.value) expandedGroup = undefined;
    if (shown === index) shown = -1;
    focusAt(Math.max(0, Math.min(index, matches.length - 2)));
  }

  function moveRow(from: number, to: number, focus = false) {
    if (!canDragRows || from === to || from < 0 || to < 0 || from >= matches.length || to >= matches.length) return;
    const moved = matches[from];
    play("tap");
    onchange(reorderSelectedRows(list, from, to, activeCatalog));
    announce(`${moved.name}, position ${to + 1} of ${matches.length}`);
    if (focus) focusAt(to);
  }

  function toggleRow(entry: CatalogItem) {
    if (drag.consumeClick()) return;
    if (!entry.members?.length) return;
    play("tap");
    expandedGroup = expandedGroup === entry.value ? undefined : entry.value;
    hoveredSwatch = undefined;
  }

  function toggleSwatch(group: CatalogItem, member: CatalogItem, enabled: boolean) {
    if (swatchDrag.consumeClick()) return;
    play("tap");
    const next = toggleGroupMembers(list, group, [member.value], enabled, activeCatalog, sortable);
    onchange(next);
    if (tickedMembers(group, next).length === 0 && expandedGroup === group.value) {
      expandedGroup = undefined;
    }
  }

  function selectAllInGroup(group: CatalogItem) {
    if (!group.members?.length) return;
    play("tap");
    onchange(
      toggleGroupMembers(
        list,
        group,
        group.members.map((member) => member.value),
        true,
        activeCatalog,
        sortable,
      ),
    );
  }

  function moveSwatch(group: CatalogItem, from: number, to: number, focus = false) {
    const ticked = tickedMembers(group, list);
    if (!sortable || from === to || from < 0 || to < 0 || from >= ticked.length || to >= ticked.length) return;
    const moved = ticked[from];
    play("tap");
    onchange(reorderGroupMembers(list, group, from, to, activeCatalog));
    announce(`${moved.name}, position ${to + 1} of ${ticked.length}`);
    if (focus) {
      tick().then(() => swatchBox?.querySelector<HTMLElement>(`[data-swatch="${CSS.escape(moved.value)}"]`)?.focus());
    }
  }

  function swatchKey(event: KeyboardEvent, group: CatalogItem, tickedIndex: number) {
    if (!sortable || tickedIndex < 0 || !event.altKey) return;
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    moveSwatch(group, tickedIndex, tickedIndex + (event.key === "ArrowLeft" ? -1 : 1), true);
  }

  function key(event: KeyboardEvent, index: number) {
    if (event.key === "Delete" || event.key === "Backspace") {
      event.preventDefault();
      removeRow(index);
      return;
    }
    if (canDragRows && event.altKey && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
      event.preventDefault();
      moveRow(index, index + (event.key === "ArrowLeft" ? -1 : 1), true);
      return;
    }
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const all = items();
    const here = all[index];
    let next: number | undefined;
    if (event.key === "ArrowRight") next = index + 1;
    else if (event.key === "ArrowLeft") next = index - 1;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = all.length - 1;
    else if ((event.key === "ArrowDown" || event.key === "ArrowUp") && here) {
      const down = event.key === "ArrowDown";
      const rows = [...new Set(all.map((item) => item.offsetTop))].sort((a, b) => a - b);
      const row = rows[rows.indexOf(here.offsetTop) + (down ? 1 : -1)];
      if (row === undefined) return;
      const center = here.offsetLeft + here.offsetWidth / 2;
      let best = -1;
      all.forEach((item, i) => {
        if (item.offsetTop !== row) return;
        const distance = Math.abs(item.offsetLeft + item.offsetWidth / 2 - center);
        if (best < 0 || distance < Math.abs(all[best].offsetLeft + all[best].offsetWidth / 2 - center)) best = i;
      });
      next = best;
    }
    if (next === undefined) return;
    event.preventDefault();
    if (next >= 0 && next < all.length) focusAt(next);
  }

  function toggleAll() {
    play("tap");
    expanded = !expanded;
  }

  function filterKey(event: KeyboardEvent) {
    if (event.key === "Escape" && query) {
      event.preventDefault();
      event.stopPropagation();
      query = "";
    }
  }

  let confirming = $state(false);
  let clearButton = $state<HTMLButtonElement>();

  function clear() {
    const row = clearButton?.closest(".cg-row");
    confirming = false;
    play("confirm");
    query = "";
    expanded = false;
    expandedGroup = undefined;
    onchange([]);
    tick().then(() => row?.querySelector<HTMLElement>("button[popovertarget]")?.focus());
  }

  function cancelClear() {
    confirming = false;
    clearButton?.focus();
  }

  // "Magma cream" -> "MC", "Stone" -> "St"
  function initials(name: string): string {
    const words = name.split(/\s+/).filter(Boolean);
    return (words.length > 1 ? words[0][0] + words[1][0] : name.slice(0, 2)).toUpperCase().slice(0, 2);
  }

  function tileArt(entry: CatalogItem, ticked: CatalogItem[]) {
    if (entry.members?.length && !entry.declared && ticked.length === 1) {
      return {
        id: ticked[0].iconId ?? ticked[0].value,
        kind: ticked[0].iconKind ?? defaultKind ?? "item",
        grayscale: false,
        name: ticked[0].name,
      };
    }
    return {
      id: entry.iconId ?? entry.value,
      kind: entry.iconKind ?? defaultKind ?? "item",
      grayscale: !!entry.group,
      name: entry.name,
    };
  }

  function entrySummary(entry: CatalogItem): string {
    if (!entry.members?.length) return entry.name;
    const ticked = tickedMembers(entry, list);
    if (!entry.declared && ticked.length === 1) return `${ticked[0].name} (${entry.name}, 1/${entry.members.length})`;
    return `${entry.name} · ${ticked.length}/${entry.members.length}`;
  }

  const readout = $derived.by(() => {
    if (hoveredSwatch) return hoveredSwatch;
    const entry = matches[shown];
    if (!entry) return "";
    return entrySummary(entry);
  });
</script>

{#if list.length === 0}
  <span class="cg-hint empty">Empty</span>
{:else}
  {#if filterable}
    <input
      class="cg-field filter"
      bind:this={filter}
      bind:value={query}
      placeholder="Filter {allRows.length} entries"
      spellcheck="false"
      aria-label="Filter {label}"
      onkeydown={filterKey}
    />
  {/if}
  <div
    class="entries"
    class:tiles
    class:collapsed={!open}
    role="list"
    aria-label={label}
    bind:this={box}
  >
    {#each matches as entry, index (entry.value)}
      {@const hidden = index >= reachable}
      {@const hasMembers = !!entry.members?.length}
      {@const ticked = hasMembers ? tickedMembers(entry, list) : []}
      {@const total = entry.members?.length ?? 0}
      {@const partial = hasMembers && ticked.length > 0 && ticked.length < total}
      {@const art = tileArt(entry, ticked)}
      {@const lifted = canDragRows && drag.active === index}
      <div
        class="entry"
        class:lifted
        role="listitem"
        inert={hidden}
        aria-hidden={hidden || undefined}
        data-drag-index={canDragRows && !hidden ? index : undefined}
        data-drop={canDragRows && drag.dropIndex === index ? drag.dropSide : undefined}
        style:translate={lifted ? `${drag.dx}px ${drag.dy}px` : undefined}
        animate:flip={{ duration: drag.active >= 0 ? 0 : flipDuration(180), easing: easeOut }}
        onpointerenter={() => (shown = index)}
        onpointerleave={() => (shown = -1)}
      >
        {#if tiles}
          <button
            class="tile"
            class:draggable={canDragRows}
            class:open={expandedGroup === entry.value}
            data-entry
            tabindex={index === stop ? 0 : -1}
            title={entrySummary(entry)}
            aria-label={entrySummary(entry)}
            aria-expanded={hasMembers ? expandedGroup === entry.value : undefined}
            aria-keyshortcuts={canDragRows ? "Delete Alt+ArrowLeft Alt+ArrowRight" : "Delete"}
            onclick={() => toggleRow(entry)}
            onfocus={() => ((current = index), (shown = index))}
            onblur={() => (shown = -1)}
            onkeydown={(event) => key(event, index)}
            onpointerdown={canDragRows ? (event) => drag.down(event, index, box) : undefined}
            onpointermove={canDragRows ? (event) => drag.move(event) : undefined}
            onpointerup={canDragRows ? (event) => drag.up(event, moveRow) : undefined}
            onpointercancel={canDragRows ? (event) => drag.cancel(event) : undefined}
            onlostpointercapture={canDragRows ? (event) => drag.cancel(event) : undefined}
          >
            <ItemIcon
              id={art.id}
              size={art.kind === "effect" ? 18 : 24}
              kind={art.kind}
              grayscale={art.grayscale}
              fallback
              initials={initials(art.name)}
            />
            {#if hasMembers && (partial || ticked.length > 1)}
              <span class="badge num" class:partial aria-hidden="true">{ticked.length}</span>
            {/if}
          </button>
          <button class="x" tabindex="-1" aria-label="Remove {entry.name}" onclick={() => removeRow(index)}>×</button>
        {:else}
          <span class="cg-chip chip" class:open={expandedGroup === entry.value}>
            <button
              class="name"
              class:draggable={canDragRows}
              data-entry
              tabindex={index === stop ? 0 : -1}
              title={entrySummary(entry)}
              aria-label={entrySummary(entry)}
              aria-expanded={hasMembers ? expandedGroup === entry.value : undefined}
              aria-keyshortcuts={canDragRows ? "Delete Alt+ArrowLeft Alt+ArrowRight" : "Delete"}
              onclick={() => toggleRow(entry)}
              onfocus={() => (current = index)}
              onkeydown={(event) => key(event, index)}
              onpointerdown={canDragRows ? (event) => drag.down(event, index, box) : undefined}
              onpointermove={canDragRows ? (event) => drag.move(event) : undefined}
              onpointerup={canDragRows ? (event) => drag.up(event, moveRow) : undefined}
              onpointercancel={canDragRows ? (event) => drag.cancel(event) : undefined}
              onlostpointercapture={canDragRows ? (event) => drag.cancel(event) : undefined}
            >
              {entry.name}{#if hasMembers}<span class="count num"> {ticked.length}/{total}</span>{/if}
            </button>
            <button class="x" tabindex="-1" aria-label="Remove {entry.name}" onclick={() => removeRow(index)}>×</button>
          </span>
        {/if}
      </div>
    {:else}
      <span class="cg-hint">Nothing matches “{query}”</span>
    {/each}
  </div>

  {#if openGroup && openGroup.members}
    {@const total = openGroup.members.length}
    <div class="tray" transition:expand>
      <div class="tray-head">
        <span class="t-footnote tray-title">{openGroup.name}</span>
        <span class="t-footnote l3 num">{openTicked.length}/{total}</span>
        {#if openTicked.length < total}
          <button class="cg-pill quiet small" onclick={() => selectAllInGroup(openGroup)}>All</button>
        {/if}
        <button class="tray-close" aria-label="Close {openGroup.name} members" onclick={() => (expandedGroup = undefined)}>×</button>
      </div>
      <div class="swatches" bind:this={swatchBox} role="group" aria-label="{openGroup.name} members">
        {#each openSwatches as member (member.value)}
          {@const tickedIndex = openTicked.indexOf(member)}
          {@const on = tickedIndex >= 0}
          {@const canDragSwatch = sortable && on && openTicked.length > 1}
          {@const lifted = canDragSwatch && swatchDrag.active === tickedIndex}
          <button
            class="swatch"
            class:on
            class:draggable={canDragSwatch}
            class:lifted
            data-swatch={member.value}
            data-drag-index={canDragSwatch ? tickedIndex : undefined}
            data-drop={canDragSwatch && swatchDrag.dropIndex === tickedIndex ? swatchDrag.dropSide : undefined}
            style:translate={lifted ? `${swatchDrag.dx}px ${swatchDrag.dy}px` : undefined}
            title={member.name}
            aria-label={canDragSwatch ? `${member.name}, position ${tickedIndex + 1} of ${openTicked.length}` : member.name}
            aria-pressed={on}
            aria-keyshortcuts={canDragSwatch ? "Alt+ArrowLeft Alt+ArrowRight" : undefined}
            animate:flip={{ duration: swatchDrag.active >= 0 ? 0 : flipDuration(160), easing: easeOut }}
            onclick={() => toggleSwatch(openGroup, member, !on)}
            onpointerenter={() => (hoveredSwatch = member.name)}
            onpointerleave={() => (hoveredSwatch = undefined)}
            onfocus={() => (hoveredSwatch = member.name)}
            onblur={() => (hoveredSwatch = undefined)}
            onkeydown={(event) => swatchKey(event, openGroup, tickedIndex)}
            onpointerdown={canDragSwatch ? (event) => swatchDrag.down(event, tickedIndex, swatchBox) : undefined}
            onpointermove={canDragSwatch ? (event) => swatchDrag.move(event) : undefined}
            onpointerup={canDragSwatch ? (event) => swatchDrag.up(event, (f, t) => moveSwatch(openGroup, f, t)) : undefined}
            onpointercancel={canDragSwatch ? (event) => swatchDrag.cancel(event) : undefined}
            onlostpointercapture={canDragSwatch ? (event) => swatchDrag.cancel(event) : undefined}
          >
            {#if member.iconId && member.iconKind}
              <ItemIcon
                id={member.iconId}
                size={member.iconKind === "effect" ? 18 : 20}
                kind={member.iconKind}
                fallback
                initials={initials(member.name)}
              />
            {:else}
              <span class="swatch-text">{initials(member.name)}</span>
            {/if}
          </button>
        {/each}
      </div>
    </div>
  {/if}

  <div class="footer">
    <span class="t-footnote readout" aria-hidden="true">{tiles || hoveredSwatch ? readout : ""}</span>
    {#if hiddenCount > 0 || expanded}
      <button class="cg-pill quiet small" aria-expanded={expanded} onclick={toggleAll}>
        {expanded ? "Show less" : `Show all ${matches.length}`}
      </button>
    {/if}
    <div class="anchor">
      <button
        class="cg-pill quiet small"
        bind:this={clearButton}
        aria-haspopup="dialog"
        aria-expanded={confirming}
        onclick={() => (confirming = !confirming)}>Clear</button
      >
      {#if confirming}
        <ConfirmPopover
          title="Clear {label}?"
          text={list.length === 1 ? "The entry is removed." : `All ${list.length} entries are removed.`}
          action="Clear"
          placement="end"
          anchor={clearButton}
          onconfirm={clear}
          oncancel={cancelClear}
        />
      {/if}
    </div>
  </div>
{/if}
<span class="sr-only" role="status" aria-live="polite">{announcement}</span>

<style>
  .empty { display: block; margin-top: 4px; }
  .filter { width: 100%; height: 26px; margin-top: 6px; }
  /* The padding gives focus rings room inside the clip; the negative margin keeps entries on the row's insets */
  .entries {
    --pad: 3px;
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    position: relative;
    margin: 3px calc(-1 * var(--pad)) 0;
    padding: var(--pad);
  }
  .entries.collapsed { overflow: clip; max-height: calc(2 * var(--pad) + 24px * 2 + 4px); }
  .entries.tiles.collapsed { max-height: calc(2 * var(--pad) + 28px * 2 + 4px); }
  .entry { position: relative; min-width: 0; max-width: 100%; }
  .entry.lifted,
  .swatch.lifted { z-index: 4; pointer-events: none; }
  .entry.lifted .tile,
  .entry.lifted .chip,
  .swatch.lifted { box-shadow: inset 0 0 0 1px var(--accent), 0 6px 18px rgb(0 0 0 / 0.35); }
  .entry[data-drop]::after,
  .swatch[data-drop]::after {
    content: "";
    position: absolute;
    top: 2px;
    bottom: 2px;
    width: 2px;
    border-radius: 1px;
    background: var(--accent);
    pointer-events: none;
  }
  .entry[data-drop="before"]::after,
  .swatch[data-drop="before"]::after { left: -3px; }
  .entry[data-drop="after"]::after,
  .swatch[data-drop="after"]::after { right: -3px; }
  .draggable { cursor: grab; touch-action: none; -webkit-user-select: none; user-select: none; }
  .tile {
    position: relative;
    width: 28px;
    height: 28px;
    display: grid;
    place-items: center;
    border-radius: 6px;
    background: var(--fill);
    box-shadow: inset 0 0 0 0.5px var(--line);
    transition: background-color var(--t-hover) ease, box-shadow var(--t-hover) ease;
  }
  .tile:hover { background: var(--fill-2); }
  .tile.open { background: var(--accent-tint); box-shadow: inset 0 0 0 1px var(--accent); }
  /* The tile is the placeholder's backdrop */
  .tile :global(.initial) { background: transparent; }
  .badge {
    position: absolute;
    right: 1px;
    bottom: 1px;
    min-width: 12px;
    height: 11px;
    padding: 0 2.5px;
    border-radius: 4px;
    background: rgb(26 28 34 / 0.88);
    box-shadow: 0 0 0 0.5px var(--line);
    font-size: 9px;
    line-height: 11px;
    font-weight: 650;
    color: var(--label);
    pointer-events: none;
  }
  .badge.partial { color: #9ab5ff; }
  .tiles .x {
    position: absolute;
    top: 1px;
    right: 1px;
    width: 14px;
    height: 14px;
    border-radius: 7px;
    display: grid;
    place-items: center;
    font-size: 11px;
    line-height: 1;
    color: #fff;
    background: rgb(40 42 48 / 0.92);
    box-shadow: 0 0 0 0.5px var(--line);
    opacity: 0;
    transition: opacity var(--t-press) ease;
  }
  .entry:hover .x { opacity: 1; }
  .tiles .x:hover { background: var(--negative); }
  .chip { color: var(--label); }
  .chip.open { background: var(--accent-tint); box-shadow: inset 0 0 0 1px rgb(70 119 255 / 0.6); }
  .name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 13px; border-radius: 4px; }
  .count { color: var(--label-2); font-size: 12px; }

  .tray {
    margin-top: 6px;
    padding: 6px 8px 8px;
    border-radius: var(--r-control);
    background: rgb(255 255 255 / 0.04);
    box-shadow: inset 0 0 0 0.5px var(--line);
  }
  .tray-head { display: flex; align-items: center; gap: 6px; margin-bottom: 6px; }
  .tray-title { flex: 1; min-width: 0; font-weight: 600; color: var(--label-2); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .tray-close {
    width: 20px;
    height: 20px;
    border-radius: 10px;
    display: grid;
    place-items: center;
    font-size: 14px;
    line-height: 1;
    color: var(--label-2);
  }
  .tray-close:hover { background: var(--fill-2); color: var(--label); }
  .swatches { display: flex; flex-wrap: wrap; gap: 3px; }
  .swatch {
    position: relative;
    width: 24px;
    height: 24px;
    display: grid;
    place-items: center;
    border-radius: 5px;
    background: var(--fill);
    box-shadow: inset 0 0 0 0.5px var(--line);
    opacity: 0.42;
    transition: opacity var(--t-hover) ease, background-color var(--t-hover) ease, box-shadow var(--t-hover) ease;
  }
  .swatch:hover { opacity: 0.85; background: var(--fill-2); }
  .swatch.on { opacity: 1; background: var(--accent-tint); box-shadow: inset 0 0 0 1px rgb(70 119 255 / 0.65); }
  .swatch :global(.initial) { background: transparent; }
  .swatch-text { font-size: 10px; font-weight: 600; color: var(--label-2); }

  .footer { display: flex; align-items: center; gap: 4px; margin-top: 4px; min-height: 24px; }
  .readout { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--label-2); }
  .small { height: 24px; font-size: 12px; }
  .anchor { position: relative; }
</style>
