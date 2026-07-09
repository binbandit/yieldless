import { createQueue, QueueClosedError, type AsyncQueue } from "yieldless/queue";

/**
 * Options for {@link createPubSub}.
 *
 * @category models
 * @since 0.2.0
 */
export interface PubSubOptions {
  /** Number of most recent values replayed to new subscribers. */
  readonly replay?: number;
  /**
   * Capacity for each subscriber queue. Defaults to unbounded. When a bounded
   * subscriber queue is full, publishing drops that subscriber's oldest
   * buffered value (sliding window) instead of blocking the publisher.
   */
  readonly subscriberCapacity?: number;
}

/**
 * Subscription returned by {@link PubSub.subscribe}.
 *
 * @category models
 * @since 0.2.0
 */
export interface PubSubSubscription<T> extends AsyncIterable<T> {
  close(): void;
  next(): Promise<IteratorResult<T>>;
}

/**
 * In-memory publish/subscribe fanout.
 *
 * ## AI Usage
 * `publish()` is fire-and-forget and returns the subscriber count. It does not
 * wait for subscribers to consume values.
 *
 * @category models
 * @since 0.2.0
 */
export interface PubSub<T, E = Error> {
  readonly closed: boolean;
  readonly subscriberCount: number;
  close(reason?: E): void;
  publish(value: T): number;
  subscribe(): PubSubSubscription<T>;
}

interface Subscriber<T, E> {
  readonly iterator: AsyncIterator<T>;
  readonly queue: AsyncQueue<T, E>;
  readonly subscription: PubSubSubscription<T>;
}

function validateReplay(replay: number): void {
  if (!Number.isInteger(replay) || replay < 0) {
    throw new RangeError("replay must be a non-negative integer.");
  }
}

/**
 * Creates an in-memory pub/sub fanout backed by per-subscriber queues.
 *
 * ## Details
 * Each subscriber receives values published after it subscribes, plus optional
 * replay history. Closing the pub/sub closes every subscriber.
 *
 * ## AI Usage
 * Use for local process coordination, test harnesses, and lightweight event
 * fanout. Do not use as a durable message bus.
 *
 * @example
 * ```ts
 * import { createPubSub } from "yieldless/pubsub";
 *
 * const pubsub = createPubSub<string>({ replay: 1 });
 * const subscription = pubsub.subscribe();
 * pubsub.publish("ready");
 * ```
 *
 * @category constructors
 * @since 0.2.0
 */
export function createPubSub<T, E = Error>(
  options: PubSubOptions = {},
): PubSub<T, E> {
  const replay = options.replay ?? 0;
  const subscriberCapacity =
    options.subscriberCapacity ?? Number.POSITIVE_INFINITY;

  validateReplay(replay);

  const subscribers = new Set<Subscriber<T, E>>();
  const history: T[] = [];
  let closed = false;
  let closeReason: E = new QueueClosedError("PubSub is closed.") as E;

  const removeSubscriber = (subscriber: Subscriber<T, E>): void => {
    subscribers.delete(subscriber);
    subscriber.queue.close(closeReason);
  };

  return {
    get closed(): boolean {
      return closed;
    },
    get subscriberCount(): number {
      return subscribers.size;
    },
    close(reason: E = new QueueClosedError("PubSub is closed.") as E): void {
      if (closed) {
        return;
      }

      closed = true;
      closeReason = reason;

      for (const subscriber of subscribers) {
        subscriber.queue.close(reason);
      }

      subscribers.clear();
    },
    publish(value: T): number {
      if (closed) {
        return 0;
      }

      if (replay > 0) {
        history.push(value);

        if (history.length > replay) {
          history.shift();
        }
      }

      for (const subscriber of subscribers) {
        // Bounded subscriber queues behave as sliding windows: when a slow
        // subscriber's buffer is full, the oldest value is dropped so memory
        // stays bounded and the publisher never waits.
        if (
          subscriberCapacity !== Number.POSITIVE_INFINITY &&
          subscriber.queue.size >= subscriberCapacity
        ) {
          subscriber.queue.tryTake();
        }

        void subscriber.queue.offer(value);
      }

      return subscribers.size;
    },
    subscribe(): PubSubSubscription<T> {
      const queue = createQueue<T, E>({ capacity: subscriberCapacity });

      for (const item of history) {
        void queue.offer(item);
      }

      let subscriber: Subscriber<T, E>;
      const iterator = queue[Symbol.asyncIterator]();
      const subscription: PubSubSubscription<T> = {
        close(): void {
          removeSubscriber(subscriber);
        },
        async next(): Promise<IteratorResult<T>> {
          return await iterator.next();
        },
        [Symbol.asyncIterator](): AsyncIterator<T> {
          return subscription;
        },
      };

      subscriber = {
        iterator,
        queue,
        subscription,
      };

      if (closed) {
        queue.close(closeReason);
        return subscription;
      }

      subscribers.add(subscriber);

      return subscription;
    },
  };
}
