/** Photos of people for the canvases: asks for each person once, and loads each picture once. */
import type { AvatarRequest } from '../../core/types';

export class Photos {
  /** Photo URL per person key; null means none, so initials are drawn. */
  urls = new Map<string, string | null>();
  private images = new Map<string, HTMLImageElement>();
  private asked = new Set<string>();
  private want: AvatarRequest[] = [];

  constructor(
    private onLoad: () => void,
    private onNeed: (people: AvatarRequest[]) => void,
  ) {}

  /** The picture, or null when there is none or it isn't here yet. */
  of(who: AvatarRequest): HTMLImageElement | null {
    const url = this.urls.get(who.key);
    if (url === undefined && !this.asked.has(who.key)) {
      this.asked.add(who.key);
      this.want.push(who);
    }
    if (!url) return null;
    let img = this.images.get(url);
    if (!img) {
      img = new Image();
      img.decoding = 'async';
      img.referrerPolicy = 'no-referrer';
      img.onload = this.onLoad;
      img.src = url;
      this.images.set(url, img);
    }
    return img.complete && img.naturalWidth > 0 ? img : null;
  }

  /** Asks for everyone who was missing since last time. */
  ask(): void {
    if (this.want.length) this.onNeed(this.want.splice(0));
  }

  /** Forgets who was asked about. */
  reset(): void {
    this.asked.clear();
    this.urls = new Map();
  }
}
