export declare class RingBuffer<T> {
    #private;
    private readonly capacity;
    constructor(capacity: number);
    push(value: T): void;
    values(): T[];
}
