/** A stored or requested time, in epoch milliseconds. */
export const time = (value: string) => new Date(value).getTime();
/** Whether a value read from a file or a request is a time written as text. */
export const validTime = (value: unknown): value is string => typeof value === "string" && value.length <= 40 && !Number.isNaN(time(value));
