// Pointer-capture drag reordering for wrapped rows of chips, tiles and swatches. Lifts the real element with CSS
// translate (no DOM clone), computes drop spots from layout midpoints and commits once on release so Svelte's flip
// animation settles siblings cleanly.

const THRESHOLD_PX = 4;

type SlotRect = { index: number; left: number; right: number; top: number; bottom: number };

/** @agent gemini-4-neon */
export class DragReorder {
  /** Index of the lifted item while a drag is active, else -1. */
  active = $state(-1);
  /** Local CSS pixel offset of the lifted item. */
  dx = $state(0);
  dy = $state(0);
  /** Neighbor index displaying the drop indicator bar, or -1 when idle or on a no-op spot. */
  dropIndex = $state(-1);
  dropSide = $state<"before" | "after">("before");

  #pointerId = -1;
  #from = -1;
  #target = -1;
  #startX = 0;
  #startY = 0;
  #started = false;
  #justDragged = false;
  #itemEl: HTMLElement | undefined;
  #container: HTMLElement | undefined;
  #selector = "[data-drag-index]";
  #rects: SlotRect[] = [];
  #offEscape: (() => void) | undefined;

  /**
   * Begins tracking a potential drag from `index`. Ignored for non-primary buttons or when another drag is active.
   */
  down(event: PointerEvent, index: number, container: HTMLElement | undefined, selector = "[data-drag-index]") {
    if (event.button !== 0 || this.#pointerId !== -1 || !container) return;
    const item = event.currentTarget as HTMLElement;
    this.#pointerId = event.pointerId;
    this.#from = index;
    this.#target = index;
    this.#startX = event.clientX;
    this.#startY = event.clientY;
    this.#started = false;
    this.#justDragged = false;
    this.#itemEl = item;
    this.#container = container;
    this.#selector = selector;
    item.setPointerCapture(event.pointerId);
  }

  move(event: PointerEvent) {
    if (event.pointerId !== this.#pointerId || !this.#itemEl || !this.#container) return;
    if (!this.#started) {
      if (Math.hypot(event.clientX - this.#startX, event.clientY - this.#startY) < THRESHOLD_PX) return;
      this.#activate();
    }
    const zoom = this.#itemEl.currentCSSZoom || 1;
    this.dx = (event.clientX - this.#startX) / zoom;
    this.dy = (event.clientY - this.#startY) / zoom;
    this.#updateDrop(event.clientX, event.clientY);
  }

  up(event: PointerEvent, onreorder: (from: number, to: number) => void) {
    if (event.pointerId !== this.#pointerId) return;
    const wasStarted = this.#started;
    const from = this.#from;
    const to = this.#target;
    this.#reset();
    if (wasStarted) {
      this.#justDragged = true;
      queueMicrotask(() => (this.#justDragged = false));
      if (to !== from && to >= 0) onreorder(from, to);
    }
  }

  /** Cancels an active drag without reordering (called on pointercancel, lostpointercapture or Escape). */
  cancel(event?: PointerEvent) {
    if (event && event.pointerId !== this.#pointerId) return;
    if (this.#started) {
      this.#justDragged = true;
      queueMicrotask(() => (this.#justDragged = false));
    }
    this.#reset();
  }

  /** Returns true once when a click event immediately follows a completed drag, so callers skip toggling. */
  consumeClick(): boolean {
    if (!this.#justDragged) return false;
    this.#justDragged = false;
    return true;
  }

  /** Cleans up global cursor and key listeners when the owning component unmounts. */
  dispose() {
    this.#reset();
  }

  #activate() {
    this.#started = true;
    this.active = this.#from;
    this.#rects = [...(this.#container?.querySelectorAll<HTMLElement>(this.#selector) ?? [])]
      .map((element) => {
        const rect = element.getBoundingClientRect();
        return {
          index: Number(element.dataset.dragIndex),
          left: rect.left,
          right: rect.right,
          top: rect.top,
          bottom: rect.bottom,
        };
      })
      .filter((entry) => Number.isFinite(entry.index))
      .sort((a, b) => a.index - b.index);
    document.documentElement.classList.add("dragging-reorder");
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      this.cancel();
    };
    window.addEventListener("keydown", onKey, true);
    this.#offEscape = () => window.removeEventListener("keydown", onKey, true);
  }

  #updateDrop(clientX: number, clientY: number) {
    if (!this.#rects.length) {
      this.dropIndex = -1;
      this.#target = this.#from;
      return;
    }
    // Group snapshotted rects into visual rows so multi-line chip/tile grids resolve on the closest row first
    const rows: SlotRect[][] = [];
    for (const rect of this.#rects) {
      const current = rows.at(-1);
      if (!current || rect.top >= current[0].bottom - 2) rows.push([rect]);
      else current.push(rect);
    }
    let bestRow = rows[0];
    let bestDist = Infinity;
    for (const row of rows) {
      const top = Math.min(...row.map((r) => r.top));
      const bottom = Math.max(...row.map((r) => r.bottom));
      const dist = clientY < top ? top - clientY : clientY > bottom ? clientY - bottom : 0;
      if (dist < bestDist) {
        bestDist = dist;
        bestRow = row;
      }
    }
    let insertAt = bestRow[bestRow.length - 1].index + 1;
    let indicatorIndex = bestRow[bestRow.length - 1].index;
    let side: "before" | "after" = "after";
    for (const rect of bestRow) {
      if (clientX < (rect.left + rect.right) / 2) {
        insertAt = rect.index;
        indicatorIndex = rect.index;
        side = "before";
        break;
      }
    }
    const to = insertAt > this.#from ? insertAt - 1 : insertAt;
    this.#target = to;
    if (to === this.#from) {
      this.dropIndex = -1;
    } else {
      this.dropIndex = indicatorIndex;
      this.dropSide = side;
    }
  }

  #reset() {
    if (this.#itemEl && this.#pointerId !== -1 && this.#itemEl.hasPointerCapture?.(this.#pointerId)) {
      this.#itemEl.releasePointerCapture(this.#pointerId);
    }
    this.#offEscape?.();
    this.#offEscape = undefined;
    document.documentElement.classList.remove("dragging-reorder");
    this.#pointerId = -1;
    this.#from = -1;
    this.#target = -1;
    this.#started = false;
    this.#itemEl = undefined;
    this.#container = undefined;
    this.#rects = [];
    this.active = -1;
    this.dx = 0;
    this.dy = 0;
    this.dropIndex = -1;
  }
}
