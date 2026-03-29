export class RingBuffer<T> {
  #buffer: T[]
  #index = 0
  #size = 0

  constructor(private readonly capacity: number) {
    this.#buffer = new Array<T>(capacity)
  }

  push(value: T): void {
    if (this.capacity <= 0) {
      return
    }

    this.#buffer[this.#index] = value
    this.#index = (this.#index + 1) % this.capacity
    this.#size = Math.min(this.#size + 1, this.capacity)
  }

  values(): T[] {
    if (this.#size < this.capacity) {
      return this.#buffer.slice(0, this.#size)
    }

    return this.#buffer.slice(this.#index).concat(this.#buffer.slice(0, this.#index))
  }
}
