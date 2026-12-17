import { byteArray, num } from "starknet";

/** Encoding and decoding of Cairo Serde values. */

export const U128 = 1n << 128n;

/** A u256 as its two felts, low first. */
export const u256 = (value: bigint): [string, string] => [num.toHex(value % U128), num.toHex(value / U128)];

/** Reads felts in order, the way Cairo Serde writes them. */
export class FeltReader {
  private index = 0;
  constructor(private readonly felts: string[]) {}

  felt(): bigint {
    const value = this.felts[this.index++];
    if (value === undefined) throw new Error("response too short");
    return BigInt(value);
  }

  number(): number {
    return Number(this.felt());
  }

  u256(): bigint {
    const low = this.felt();
    return low + this.felt() * U128;
  }

  hex(): string {
    return num.toHex64(this.felt());
  }

  bool(): boolean {
    return this.felt() !== 0n;
  }

  /** A Cairo ByteArray: full 31-byte words, then the pending word and its length. */
  text(): string {
    const count = Number(this.felt());
    const data = Array.from({ length: count }, () => num.toHex(this.felt()));
    const pending_word = num.toHex(this.felt());
    const pending_word_len = Number(this.felt());
    return byteArray.stringFromByteArray({ data, pending_word, pending_word_len });
  }

  /** `Array<T>` or `Span<T>`: a length, then the items. */
  array<T>(item: (reader: FeltReader) => T): T[] {
    const length = Number(this.felt());
    return Array.from({ length }, () => item(this));
  }
}

/** Calldata for a Cairo ByteArray. */
export function encodeText(text: string): string[] {
  const value = byteArray.byteArrayFromString(text);
  return [
    num.toHex(value.data.length),
    ...value.data.map((word) => num.toHex(word)),
    num.toHex(value.pending_word),
    num.toHex(value.pending_word_len),
  ];
}

/** Decodes a Cairo short string felt, like an older ERC20's symbol. */
export function decodeShortString(felt: string): string {
  let hexText = BigInt(felt).toString(16);
  if (hexText.length % 2) hexText = `0${hexText}`;
  const bytes = Uint8Array.from(hexText.match(/../g) ?? [], (pair) => parseInt(pair, 16));
  return new TextDecoder().decode(bytes.filter((b) => b !== 0));
}

/** Encodes ASCII text of at most 31 characters as a felt, like Pragma's 'ETH/USD'. */
export function encodeShortString(text: string): bigint {
  if (text.length > 31 || !/^[\x20-\x7e]*$/.test(text)) throw new Error("not a short string");
  return [...text].reduce((acc, c) => acc * 256n + BigInt(c.charCodeAt(0)), 0n);
}

/** Normalizes an address to 0x and 64 hex digits. */
export const toAddress = (value: string | bigint): string => num.toHex64(value);

/** A typed address as 0x and 64 hex digits, or null for anything that is not a non-zero address. */
export function parseAddress(value: string): string | null {
  const text = value.trim();
  if (!/^0x[0-9a-fA-F]{1,64}$/.test(text)) return null;
  const n = BigInt(text);
  if (n === 0n || n >= 2n ** 251n) return null;
  return num.toHex64(n);
}

export const sameAddress = (a: string, b: string) => BigInt(a) === BigInt(b);
