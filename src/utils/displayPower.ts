// Keep shared data channels subscribed. Only defer painting on the covered screen.
export class DisplayPower {
  private covered = false;
  private pending = new Set<() => void>();
  private frame = 0;
  private cards = new Map<string, (covered: boolean) => void>();
  private hiddenCards = new Set<string>();
  private dragging = false;
  private visibility = new Set<() => void>();

  isCovered = () => this.covered;
  onVisibility = (notify: () => void) => {
    this.visibility.add(notify);
    return () => { this.visibility.delete(notify); };
  };

  registerCard(id: string, apply: (covered: boolean) => void) {
    this.cards.set(id, apply);
    apply(!this.dragging && (this.covered || this.hiddenCards.has('card:' + id)));
    return () => { this.cards.delete(id); };
  }

  updateCards(ids: Set<string>, dragging: boolean) {
    this.hiddenCards = ids;
    this.dragging = dragging;
    this.cards.forEach((apply, id) => apply(!dragging && (this.covered || ids.has('card:' + id))));
  }

  subscribe(subscribe: (notify: () => void) => () => void, notify: () => void) {
    const stop = subscribe(() => {
      if (this.covered) this.pending.add(notify);
      else notify();
    });
    return () => {
      this.pending.delete(notify);
      stop();
    };
  }

  apply(root: HTMLElement, covered: boolean) {
    if (this.covered === covered) return;
    this.covered = covered;
    this.visibility.forEach(notify => notify());
    cancelAnimationFrame(this.frame);
    root.toggleAttribute('data-covered', covered);
    // Flush the latest values immediately without animating from a stale gauge.
    root.toggleAttribute('data-snap-meters', true);
    if (covered) return;
    const pending = this.pending;
    this.pending = new Set();
    pending.forEach(notify => notify());
    this.frame = requestAnimationFrame(() => {
      this.frame = requestAnimationFrame(() => root.removeAttribute('data-snap-meters'));
    });
  }

  dispose() {
    cancelAnimationFrame(this.frame);
    this.pending.clear();
  }
}
