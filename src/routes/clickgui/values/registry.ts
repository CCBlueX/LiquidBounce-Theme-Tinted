// Registries (items, blocks, living entities, sounds, ...) and their groups for list editors. Fetched once per
// registry and kept for the session; groups that need a loaded world retry once the player enters one.
import { request } from "../../../lib/api/client";
import type { GroupChoice, Registry, RegistryGroups } from "../../../lib/api/types";
import { humanize, idName } from "../tree";

export type IconKind = "item" | "effect" | "entity";

export type CatalogItem = {
  value: string;
  name: string;
  /** Registry or item id passed to ItemIcon; undefined when the entry has no art. */
  iconId?: string;
  /** Which resource route renders `iconId` (declared groups always use item art even in entity registries). */
  iconKind?: IconKind;
  group?: boolean;
  declared?: boolean;
  members?: CatalogItem[];
};

export type RegistryCatalog = {
  items: CatalogItem[];
  byValue: Map<string, CatalogItem>;
  /** Maps both a group's value and each of its members' values to the owning row item. */
  rowByValue: Map<string, CatalogItem>;
  defaultIconKind?: IconKind;
};

const registryCache = new Map<string, Promise<Registry>>();
const groupsCache = new Map<string, Promise<RegistryGroups>>();

/** @agent claude-opus-5-5 */
export function registry(name: string): Promise<Registry> {
  let entry = registryCache.get(name);
  if (!entry) {
    entry = request<Registry>("GET", `/registry/${encodeURIComponent(name)}`);
    // A failed load is retried the next time a picker opens
    entry.catch(() => registryCache.delete(name));
    registryCache.set(name, entry);
  }
  return entry;
}

/**
 * Fetches tag/parent/category relations for a registry; returns `{}` when unsupported or outside a world.
 *
 * @agent gemini-4-neon
 */
export function registryGroups(name: string): Promise<RegistryGroups> {
  let entry = groupsCache.get(name);
  if (!entry) {
    entry = request<RegistryGroups>("GET", `/registry/${encodeURIComponent(name)}/groups`).then(
      (data) => {
        if (!data || Object.keys(data).length === 0) groupsCache.delete(name);
        return data ?? {};
      },
      () => {
        // Registries like blocks and living_entity_type require a world; retry next time instead of caching empty
        groupsCache.delete(name);
        return {};
      },
    );
    groupsCache.set(name, entry);
  }
  return entry;
}

/**
 * How entries of a registry are drawn: item art for items/blocks, effect art for effects, entity renders for entities.
 *
 * @agent claude-opus-5-5
 * @agent gemini-4-neon
 */
export function iconKind(registryName: string): IconKind | undefined {
  if (/^(item|items|block|blocks)$/.test(registryName)) return "item";
  if (registryName === "mob_effect") return "effect";
  if (registryName === "entity_type" || registryName === "living_entity_type") return "entity";
  return undefined;
}

/** @agent gemini-4-neon */
function groupLabel(groupId: string, entries: Registry): string {
  const known = entries[groupId]?.name;
  if (known) return known;
  return groupId
    .replace(/^.*:/, "")
    .split("_")
    .filter(Boolean)
    .map((word) => word[0].toUpperCase() + word.slice(1))
    .join(" ");
}

/**
 * Builds the grouped catalog for a registry plus any setting-declared groups (`#hostile`, `#sword`, ...).
 * Declared groups inherit members from a matching registry group when one exists and deduplicate it.
 *
 * @agent gemini-4-neon
 */
export function buildCatalog(
  registryName: string,
  entries: Registry,
  relations: RegistryGroups = {},
  declaredGroups: GroupChoice[] = [],
): RegistryCatalog {
  const kind = iconKind(registryName);
  const groupOf = (id: string): string | undefined => {
    const seen = new Set<string>();
    let current: string | undefined = id;
    while (current && !seen.has(current)) {
      seen.add(current);
      const relation: RegistryGroups[string] | undefined = relations[current];
      if (!relation) break;
      if (relation.relation === "group") return relation.relative;
      current = relation.relative;
    }
    return current !== id ? current : undefined;
  };

  const flat: CatalogItem[] = Object.entries(entries)
    .map(([value, entry]): CatalogItem => ({
      value,
      name: entry.name || idName(value),
      iconId: kind ? value : undefined,
      iconKind: kind,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));

  const parents = new Set<string>();
  for (const item of flat) {
    const g = groupOf(item.value);
    if (g) parents.add(g);
  }

  const byGroup = new Map<string, CatalogItem[]>();
  const ungrouped: CatalogItem[] = [];
  for (const item of flat) {
    const group = groupOf(item.value) ?? (parents.has(item.value) ? item.value : undefined);
    if (group === undefined) {
      ungrouped.push(item);
    } else {
      const list = byGroup.get(group);
      if (list) list.push(item);
      else byGroup.set(group, [item]);
    }
  }

  const registryGroupItems: CatalogItem[] = [...byGroup]
    .map(([group, members]): CatalogItem => ({
      value: `#${group}`,
      name: groupLabel(group, entries),
      iconId: kind ? (entries[group] ? group : members[0]?.value) : undefined,
      iconKind: kind,
      group: true,
      declared: false,
      members,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));

  const registryGroupByValue = new Map(registryGroupItems.map((item) => [item.value, item]));
  const declaredItems: CatalogItem[] = declaredGroups.map((group) => ({
    value: group.value,
    name: humanize(group.name),
    iconId: group.icon,
    iconKind: "item",
    group: true,
    declared: true,
    members: registryGroupByValue.get(group.value)?.members,
  }));
  const declaredKeys = new Set(declaredItems.map((group) => group.value));

  const items: CatalogItem[] = [
    ...declaredItems,
    ...registryGroupItems.filter((item) => !declaredKeys.has(item.value)),
    ...ungrouped,
  ];

  const byValue = new Map<string, CatalogItem>();
  const rowByValue = new Map<string, CatalogItem>();
  for (const item of items) {
    byValue.set(item.value, item);
    rowByValue.set(item.value, item);
    if (item.members) {
      for (const member of item.members) {
        byValue.set(member.value, member);
        rowByValue.set(member.value, item);
      }
    }
  }

  return { items, byValue, rowByValue, defaultIconKind: kind };
}

/** @agent gemini-4-neon */
export function loadCatalog(registryName: string, declaredGroups: GroupChoice[] = []): Promise<RegistryCatalog> {
  return Promise.all([registry(registryName), registryGroups(registryName)]).then(([entries, relations]) =>
    buildCatalog(registryName, entries, relations, declaredGroups),
  );
}

/** @agent gemini-4-neon */
export function fallbackItem(value: string, defaultIconKind?: IconKind): CatalogItem {
  const isGroup = value.startsWith("#");
  return {
    value,
    name: isGroup ? humanize(value.slice(1)) : idName(value),
    iconId: isGroup ? undefined : defaultIconKind ? value : undefined,
    iconKind: isGroup ? undefined : defaultIconKind,
    group: isGroup,
    declared: isGroup,
  };
}

/**
 * Returns the selected members of `group` in selection order (all members when a declared group key itself is active).
 *
 * @agent gemini-4-neon
 */
export function tickedMembers(group: CatalogItem, selected: string[]): CatalogItem[] {
  const members = group.members ?? [];
  if (group.declared && selected.includes(group.value)) return members;
  const byValue = new Map(members.map((member) => [member.value, member]));
  const result: CatalogItem[] = [];
  for (const value of selected) {
    const member = byValue.get(value);
    if (member) result.push(member);
  }
  return result;
}

/**
 * Whether `item` (group, member or plain entry) is currently selected, accounting for declared parent groups.
 *
 * @agent gemini-4-neon
 */
export function isEntrySelected(item: CatalogItem, selected: string[], catalog: RegistryCatalog): boolean {
  const row = catalog.rowByValue.get(item.value);
  if (selected.includes(item.value)) return true;
  if (row?.declared && selected.includes(row.value)) return true;
  return item.members ? item.members.some((member) => selected.includes(member.value)) : false;
}

/**
 * Groups `values` into their catalog rows in first-seen order (preserving unknown ids as fallback rows).
 *
 * @agent gemini-4-neon
 */
export function groupSelectedValues(values: string[], catalog: RegistryCatalog): Map<CatalogItem, string[]> {
  const rows = new Map<CatalogItem, string[]>();
  const fallbacks = new Map<string, CatalogItem>();
  for (const value of values) {
    let row = catalog.rowByValue.get(value);
    if (!row) {
      row = fallbacks.get(value) ?? fallbackItem(value, catalog.defaultIconKind);
      fallbacks.set(value, row);
    }
    const bucket = rows.get(row);
    if (bucket) bucket.push(value);
    else rows.set(row, [value]);
  }
  return rows;
}

/** @agent gemini-4-neon */
function normalizeOrder(values: string[], catalog: RegistryCatalog, sortable: boolean): string[] {
  return sortable ? [...groupSelectedValues(values, catalog).values()].flat() : values;
}

/**
 * Toggles one or more member values of `group`, expanding or collapsing a declared group's `#key` automatically.
 *
 * @agent gemini-4-neon
 */
export function toggleGroupMembers(
  selected: string[],
  group: CatalogItem,
  values: string[],
  enabled: boolean,
  catalog: RegistryCatalog,
  sortable: boolean,
): string[] {
  if (!group.declared || !group.members?.length) {
    const next = enabled
      ? [...selected, ...values.filter((value) => !selected.includes(value))]
      : selected.filter((value) => !values.includes(value));
    return normalizeOrder(next, catalog, sortable);
  }

  const memberValues = group.members.map((member) => member.value);
  const current = selected.includes(group.value)
    ? memberValues
    : selected.filter((value) => memberValues.includes(value));
  const nextMembers = enabled
    ? [...current, ...values.filter((value) => !current.includes(value))]
    : current.filter((value) => !values.includes(value));
  const kept = selected.filter((value) => value !== group.value && !memberValues.includes(value));
  const replacement = nextMembers.length === memberValues.length ? [group.value] : nextMembers;

  // Keep the group's slot in place when editing an existing group in a sortable list
  if (sortable) {
    const firstIndex = selected.findIndex((value) => value === group.value || memberValues.includes(value));
    if (firstIndex >= 0) {
      const prefix = selected.slice(0, firstIndex).filter((value) => value !== group.value && !memberValues.includes(value));
      const suffix = selected.slice(firstIndex).filter((value) => value !== group.value && !memberValues.includes(value));
      return normalizeOrder([...prefix, ...replacement, ...suffix], catalog, true);
    }
  }
  return normalizeOrder([...kept, ...replacement], catalog, sortable);
}

/**
 * Toggles a single entry (plain item, declared group without members, or a member inside a group).
 *
 * @agent gemini-4-neon
 */
export function toggleEntry(
  selected: string[],
  item: CatalogItem,
  enabled: boolean,
  catalog: RegistryCatalog,
  sortable: boolean,
): string[] {
  const row = catalog.rowByValue.get(item.value);
  if (row && row !== item) {
    return toggleGroupMembers(selected, row, [item.value], enabled, catalog, sortable);
  }
  if (item.members?.length) {
    return toggleGroupMembers(
      selected,
      item,
      item.members.map((member) => member.value),
      enabled,
      catalog,
      sortable,
    );
  }
  const next = enabled
    ? selected.includes(item.value)
      ? selected
      : [...selected, item.value]
    : selected.filter((value) => value !== item.value);
  return normalizeOrder(next, catalog, sortable);
}

/**
 * Reorders top-level selected rows from `fromIndex` to `toIndex`.
 *
 * @agent gemini-4-neon
 */
export function reorderSelectedRows(
  selected: string[],
  fromIndex: number,
  toIndex: number,
  catalog: RegistryCatalog,
): string[] {
  const entries = [...groupSelectedValues(selected, catalog).entries()];
  if (fromIndex === toIndex || fromIndex < 0 || toIndex < 0 || fromIndex >= entries.length || toIndex >= entries.length) {
    return selected;
  }
  const [moved] = entries.splice(fromIndex, 1);
  entries.splice(toIndex, 0, moved);
  return entries.flatMap(([, values]) => values);
}

/**
 * Reorders ticked members inside `group` from `fromIndex` to `toIndex`.
 *
 * @agent gemini-4-neon
 */
export function reorderGroupMembers(
  selected: string[],
  group: CatalogItem,
  fromIndex: number,
  toIndex: number,
  catalog: RegistryCatalog,
): string[] {
  const ticked = tickedMembers(group, selected).map((member) => member.value);
  if (fromIndex === toIndex || fromIndex < 0 || toIndex < 0 || fromIndex >= ticked.length || toIndex >= ticked.length) {
    return selected;
  }
  const [moved] = ticked.splice(fromIndex, 1);
  ticked.splice(toIndex, 0, moved);
  const rows = groupSelectedValues(selected, catalog);
  return [...rows.entries()].flatMap(([row, values]) => (row === group ? ticked : values));
}
