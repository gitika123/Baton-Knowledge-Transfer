/**
 * TTS playback queue .
 * Turns play FIFO; new turn while playing → stale audio stopped; mute → queue drains silently.
 */

export interface TtsQueueItem {
  id: string;
  text: string;
  audioBuffer?: ArrayBuffer;
}

export type QueueState = "idle" | "playing" | "muted";

export interface PlaybackEvent {
  type: "started" | "stopped" | "completed" | "skipped" | "queue-drained";
  itemId?: string;
}

type Listener = (event: PlaybackEvent) => void;

export class TtsQueue {
  private queue: TtsQueueItem[] = [];
  private current: TtsQueueItem | null = null;
  private muted = false;
  private listeners: Set<Listener> = new Set();
  private audioElement: HTMLAudioElement | null = null;

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(event: PlaybackEvent) {
    if (typeof console !== "undefined" && process.env.NODE_ENV === "test") {
      console.log(`[TtsQueue] emit: ${event.type}, listeners: ${this.listeners.size}`);
    }
    for (const listener of this.listeners) listener(event);
  }

  /** Mute silences immediately and persists across turns. */
  setMuted(muted: boolean) {
    const wasMuted = this.muted;
    this.muted = muted;
    if (muted && !wasMuted) {
      this.stopCurrent();
      this.queue = [];
      this.emit({ type: "queue-drained" });
    }
  }

  isMuted(): boolean {
    return this.muted;
  }

  getState(): QueueState {
    if (this.muted) return "muted";
    return this.current ? "playing" : "idle";
  }

  /**
   * Enqueue a turn for playback. New turn while playing → stale audio stopped.
   */
  enqueue(item: TtsQueueItem) {
    if (this.muted) return; // mute → queue drains silently

    // New turn interrupts stale audio
    if (this.current) {
      this.stopCurrent();
      this.emit({ type: "skipped", itemId: this.current.id });
    }
    this.queue = []; // clear pending queue — new turn takes priority
    this.queue.push(item);
    this.playNext();
  }

  private stopCurrent() {
    if (this.audioElement) {
      this.audioElement.pause();
      this.audioElement.currentTime = 0;
      this.audioElement = null;
    }
    this.current = null;
  }

  private playNext() {
    if (this.muted) {
      this.queue = [];
      return;
    }
    const item = this.queue.shift();
    if (!item) {
      this.current = null;
      return;
    }

    this.current = item;
    this.emit({ type: "started", itemId: item.id });

    // In a real browser, this would create an Audio element and play it.
    // For testing purposes, we simulate the playback lifecycle.
    if (typeof window !== "undefined" && item.audioBuffer) {
      try {
        const blob = new Blob([item.audioBuffer], { type: "audio/mpeg" });
        const url = URL.createObjectURL(blob);
        const audio = new Audio(url);
        this.audioElement = audio;
        audio.onended = () => {
          URL.revokeObjectURL(url);
          this.emit({ type: "completed", itemId: item.id });
          this.current = null;
          this.playNext();
        };
        audio.onerror = () => {
          URL.revokeObjectURL(url);
          this.emit({ type: "completed", itemId: item.id });
          this.current = null;
          this.playNext();
        };
        audio.play().catch(() => {
          this.emit({ type: "completed", itemId: item.id });
          this.current = null;
          this.playNext();
        });
      } catch {
        this.emit({ type: "completed", itemId: item.id });
        this.current = null;
        this.playNext();
      }
    } else {
      // Non-browser environment (tests) — simulate immediate completion
      this.emit({ type: "completed", itemId: item.id });
      this.current = null;
      this.playNext();
    }
  }

  /** Clear all pending items. */
  clear() {
    this.stopCurrent();
    this.queue = [];
  }
}
