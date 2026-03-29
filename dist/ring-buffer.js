export class RingBuffer {
    capacity;
    #buffer;
    #index = 0;
    #size = 0;
    constructor(capacity) {
        this.capacity = capacity;
        this.#buffer = new Array(capacity);
    }
    push(value) {
        if (this.capacity <= 0) {
            return;
        }
        this.#buffer[this.#index] = value;
        this.#index = (this.#index + 1) % this.capacity;
        this.#size = Math.min(this.#size + 1, this.capacity);
    }
    values() {
        if (this.#size < this.capacity) {
            return this.#buffer.slice(0, this.#size);
        }
        return this.#buffer.slice(this.#index).concat(this.#buffer.slice(0, this.#index));
    }
}
