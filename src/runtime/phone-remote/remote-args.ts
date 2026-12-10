export type Args = Record<string, unknown>;

export class RemoteArgumentError extends Error {}

export function num(args: Args, name: string, min: number, max: number) {
  const value = args[name];
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new RemoteArgumentError(`${name} must be a number`);
  }
  return Math.min(max, Math.max(min, value));
}

export function str(args: Args, name: string, maxLength = 256): string {
  const value = args[name];
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.length > maxLength
  ) {
    throw new RemoteArgumentError(`${name} must be a short string`);
  }
  return value;
}

/** A paging cursor the phone got from an earlier reply, or none. */
export function cursor(args: Args): string | null {
  const value = args.cursor;
  return typeof value === "string" && value.length > 0 && value.length <= 2048
    ? value
    : null;
}
