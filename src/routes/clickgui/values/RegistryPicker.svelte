<script lang="ts">
  /**
   * @agent claude-opus-5-5
   * @agent gemini-4-neon
   */
  import { SvelteSet } from "svelte/reactivity";
  import type { GroupChoice, Registry } from "../../../lib/api/types";
  import { expand } from "../../../lib/motion";
  import { play } from "../../../lib/sound";
  import ItemIcon from "../../../lib/ui/ItemIcon.svelte";
  import { idName } from "../tree";
  import {
    iconKind,
    isEntrySelected,
    loadCatalog,
    registry,
    tickedMembers,
    toggleEntry,
    toggleGroupMembers,
    type CatalogItem,
    type RegistryCatalog,
  } from "./registry";

  // Popover to browse and search a registry. Single-pick mode (`onpick`) selects one entry and closes; multi-toggle
  // mode (`selected` + `onchange`) keeps the popover open and renders declared and registry groups with swatch grids.
  let {
    registryName,
    label,
    exclude = [],
    selected,
    groups = [],
    sortable = false,
    catalog: externalCatalog,
    buttonText,
    onpick,
    onchange,
  }: {
    registryName: string;
    label: string;
    exclude?: string[];
    selected?: string[];
    groups?: GroupChoice[];
    sortable?: boolean;
    catalog?: RegistryCatalog;
    buttonText?: string;
    onpick?: (id: string) => void;
    onchange?: (next: string[]) => void;
  } = $props();

  const id = $props.id();
  const LIMIT = 80;
  const multi = $derived(selected !== undefined && onchange !== undefined);
  const triggerText = $derived(buttonText ?? (multi && (selected?.length ?? 0) > 0 ? "Edit" : "Add"));
  const kind = $derived(iconKind(registryName));

  let pop: HTMLDivElement;
  let flatEntries = $state<[string, string][] | undefined>();
  let loadedCatalog = $state<RegistryCatalog | undefined>();
  let failed = $state(false);
  let query = $state("");
  const expanded = new SvelteSet<string>();
  let hoveredMember = $state<{ group: string; name: string }>();

  const activeCatalog = $derived(externalCatalog ?? loadedCatalog);

  function matchesQuery(item: CatalogItem, parts: string[]): boolean {
    if (!parts.length) return true;
    const name = item.name.toLowerCase();
    const value = item.value.toLowerCase();
    return parts.every((part) => name.includes(part) || value.includes(part));
  }

  const singleMatches = $derived.by(() => {
    if (multi || !flatEntries) return [];
    const q = query.trim().toLowerCase();
    const skip = new Set(exclude);
    return flatEntries.filter(([key, name]) => !skip.has(key) && (!q || name.toLowerCase().includes(q) || key.includes(q)));
  });

  const multiMatches = $derived.by(() => {
    if (!multi || !activeCatalog) return [];
    const parts = query.trim().toLowerCase().match(/\S+/g) ?? [];
    if (!parts.length) return activeCatalog.items;
    return activeCatalog.items.flatMap((item) =>
      matchesQuery(item, parts) ? item : (item.members ?? []).filter((member) => matchesQuery(member, parts)),
    );
  });

  async function toggled(event: ToggleEvent) {
    if (event.newState !== "open") {
      expanded.clear();
      hoveredMember = undefined;
      return play("close");
    }
    play("open");
    query = "";
    pop.querySelector("input")?.focus();
    if (multi) {
      if (externalCatalog) return;
      failed = false;
      try {
        loadedCatalog = await loadCatalog(registryName, groups);
      } catch {
        failed = true;
        play("error");
      }
      return;
    }
    if (flatEntries) return;
    failed = false;
    try {
      const loaded: Registry = await registry(registryName);
      flatEntries = Object.entries(loaded)
        .map(([key, entry]): [string, string] => [key, entry.name || idName(key)])
        .sort((a, b) => a[1].localeCompare(b[1]));
    } catch {
      failed = true;
      play("error");
    }
  }

  function pick(key: string) {
    pop.hidePopover();
    play("confirm");
    onpick?.(key);
  }

  function toggleItem(item: CatalogItem) {
    if (!multi || !selected || !onchange || !activeCatalog) return;
    const active = isEntrySelected(item, selected, activeCatalog);
    play("tap");
    onchange(toggleEntry(selected, item, !active, activeCatalog, sortable));
  }

  function toggleGroupAll(group: CatalogItem) {
    if (!multi || !selected || !onchange || !activeCatalog || !group.members?.length) return;
    const ticked = tickedMembers(group, selected);
    const complete = ticked.length === group.members.length;
    play("tap");
    onchange(
      toggleGroupMembers(
        selected,
        group,
        group.members.map((member) => member.value),
        !complete,
        activeCatalog,
        sortable,
      ),
    );
  }

  function toggleGroupMember(group: CatalogItem, member: CatalogItem, enabled: boolean) {
    if (!multi || !selected || !onchange || !activeCatalog) return;
    play("tap");
    onchange(toggleGroupMembers(selected, group, [member.value], enabled, activeCatalog, sortable));
  }

  function toggleExpand(value: string) {
    play("tap");
    if (expanded.has(value)) expanded.delete(value);
    else expanded.add(value);
  }

  function initials(name: string): string {
    const words = name.split(/\s+/).filter(Boolean);
    return (words.length > 1 ? words[0][0] + words[1][0] : name.slice(0, 2)).toUpperCase().slice(0, 2);
  }

  function key(event: KeyboardEvent) {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const items = [...pop.querySelectorAll<HTMLElement>("input, .cg-option")];
    const index = items.indexOf(document.activeElement as HTMLElement);
    if (index < 0) return;
    event.preventDefault();
    items[Math.min(items.length - 1, Math.max(0, index + (event.key === "ArrowDown" ? 1 : -1)))]?.focus();
  }
</script>

<button
  class="cg-pill quiet"
  popovertarget="registry-{id}"
  style:anchor-name="--registry-{id}"
  aria-label="{triggerText} {label}"
>
  {triggerText}
</button>

<div
  id="registry-{id}"
  class="cg-pop glass picker"
  class:multi
  popover="auto"
  role="dialog"
  tabindex="-1"
  aria-label="{triggerText} {label}"
  bind:this={pop}
  style:position-anchor="--registry-{id}"
  ontoggle={toggled}
  onkeydown={key}
>
  <input class="cg-field search" bind:value={query} placeholder="Filter" aria-label="Filter {label}" spellcheck="false" />
  {#if failed}
    <p class="t-footnote l2 note">This list could not be loaded from the client.</p>
  {:else if multi}
    {#if !activeCatalog}
      <p class="t-footnote l3 note">Loading</p>
    {:else if multiMatches.length === 0}
      <p class="t-footnote l2 note">Nothing matches “{query}”</p>
    {:else}
      {#each multiMatches.slice(0, LIMIT) as item (item.value)}
        {#if item.members?.length && selected}
          {@const ticked = tickedMembers(item, selected)}
          {@const complete = ticked.length === item.members.length}
          {@const partial = ticked.length > 0 && !complete}
          {@const isOpen = expanded.has(item.value)}
          <div class="group-block">
            <div class="group-row" class:active={ticked.length > 0}>
              <button
                class="cg-option group-opener"
                aria-expanded={isOpen}
                onclick={() => toggleExpand(item.value)}
              >
                {#if item.iconId && item.iconKind}
                  <ItemIcon id={item.iconId} size={item.iconKind === "effect" ? 18 : 16} kind={item.iconKind} grayscale fallback />
                {/if}
                <span class="grow">{item.name}</span>
                <span class="detail t-footnote num">
                  {(isOpen && hoveredMember?.group === item.value ? hoveredMember.name : undefined) ??
                    `${ticked.length}/${item.members.length}`}
                </span>
                <span class="chev" class:open={isOpen} aria-hidden="true">›</span>
              </button>
              <button
                class="tick"
                class:on={complete}
                class:partial
                aria-label="{complete ? 'Remove all' : 'Select all'} {item.name}"
                aria-pressed={complete ? true : partial ? "mixed" : false}
                onclick={() => toggleGroupAll(item)}
              >
                {#if complete}✓{:else if partial}–{/if}
              </button>
            </div>
            {#if isOpen}
              {@const tickedSet = new Set(ticked)}
              <div class="swatches" transition:expand>
                {#each [...ticked, ...item.members.filter((m) => !tickedSet.has(m))] as member (member.value)}
                  {@const on = tickedSet.has(member)}
                  <button
                    class="swatch"
                    class:on
                    title={member.name}
                    aria-label={member.name}
                    aria-pressed={on}
                    onclick={() => toggleGroupMember(item, member, !on)}
                    onpointerenter={() => (hoveredMember = { group: item.value, name: member.name })}
                    onpointerleave={() => (hoveredMember = undefined)}
                    onfocus={() => (hoveredMember = { group: item.value, name: member.name })}
                    onblur={() => (hoveredMember = undefined)}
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
            {/if}
          </div>
        {:else if selected}
          {@const on = isEntrySelected(item, selected, activeCatalog)}
          <button
            class="cg-option"
            role="menuitemcheckbox"
            aria-checked={on}
            onclick={() => toggleItem(item)}
          >
            {#if item.iconId && item.iconKind}
              <ItemIcon
                id={item.iconId}
                size={item.iconKind === "effect" ? 18 : 16}
                kind={item.iconKind}
                grayscale={!!item.group}
                fallback
              />
            {/if}
            <span class="grow">{item.name}</span>
            <span class="check" aria-hidden="true">{on ? "✓" : ""}</span>
          </button>
        {/if}
      {/each}
      {#if multiMatches.length > LIMIT}
        <p class="t-footnote l3 note">{multiMatches.length - LIMIT} more, type to narrow</p>
      {/if}
    {/if}
  {:else if !flatEntries}
    <p class="t-footnote l3 note">Loading</p>
  {:else if singleMatches.length === 0}
    <p class="t-footnote l2 note">Nothing matches “{query}”</p>
  {:else}
    {#each singleMatches.slice(0, LIMIT) as [entryId, name] (entryId)}
      <button class="cg-option" onclick={() => pick(entryId)}>
        {#if kind}<ItemIcon id={entryId} size={kind === "effect" ? 18 : 16} {kind} fallback />{/if}
        <span class="grow">{name}</span>
      </button>
    {/each}
    {#if singleMatches.length > LIMIT}
      <p class="t-footnote l3 note">{singleMatches.length - LIMIT} more, type to narrow</p>
    {/if}
  {/if}
</div>

<style>
  .picker { width: 240px; }
  .picker.multi { width: 280px; max-height: 360px; }
  .search { width: 100%; margin-bottom: 4px; height: 26px; }
  .note { padding: 8px 10px; }
  .group-block + .group-block { margin-top: 1px; }
  .group-row { display: flex; align-items: center; gap: 2px; border-radius: 7px; }
  .group-row.active { background: rgb(70 119 255 / 0.14); }
  .group-opener { flex: 1; min-width: 0; }
  .detail { color: var(--label-3); max-width: 90px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .chev { color: var(--label-3); font-size: 16px; line-height: 1; transition: transform var(--t-pop) var(--ease); }
  .chev.open { transform: rotate(90deg); }
  .tick {
    flex: none;
    width: 22px;
    height: 22px;
    margin-right: 4px;
    border-radius: 6px;
    display: grid;
    place-items: center;
    font-size: 12px;
    font-weight: 650;
    color: var(--label-2);
    background: var(--fill);
    box-shadow: inset 0 0 0 0.5px var(--line);
    transition: background-color var(--t-hover) ease, box-shadow var(--t-hover) ease;
  }
  .tick:hover { background: var(--fill-2); color: var(--label); }
  .tick.on { background: var(--accent-fill); color: #fff; box-shadow: none; }
  .tick.partial { background: var(--accent-tint); color: var(--label); box-shadow: inset 0 0 0 1px rgb(70 119 255 / 0.6); }
  .swatches {
    display: flex;
    flex-wrap: wrap;
    gap: 3px;
    padding: 4px 6px 6px 10px;
    margin: 2px 4px 4px 10px;
    border-left: 1.5px solid var(--line);
  }
  .swatch {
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
</style>
