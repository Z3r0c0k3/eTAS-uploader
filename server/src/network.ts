import { isIP } from "node:net";

export function isIpAllowed(address: string, cidrs: readonly string[]): boolean {
  const normalized = normalizeIp(address);
  return cidrs.some((cidr) => matchesCidr(normalized, cidr));
}

export function matchesCidr(address: string, cidr: string): boolean {
  const [networkText, prefixText] = cidr.trim().split("/");
  const network = normalizeIp(networkText ?? "");
  const candidate = normalizeIp(address);
  if (!network || !candidate || isIP(network) !== isIP(candidate)) return false;

  const bits = isIP(network) === 4 ? 32 : 128;
  const prefix = prefixText === undefined ? bits : Number.parseInt(prefixText, 10);
  if (!Number.isInteger(prefix) || prefix < 0 || prefix > bits) return false;

  const networkBytes = ipBytes(network);
  const candidateBytes = ipBytes(candidate);
  const wholeBytes = Math.floor(prefix / 8);
  const remainingBits = prefix % 8;
  for (let index = 0; index < wholeBytes; index += 1) {
    if (networkBytes[index] !== candidateBytes[index]) return false;
  }
  if (remainingBits === 0) return true;
  const mask = (0xff << (8 - remainingBits)) & 0xff;
  return (networkBytes[wholeBytes]! & mask) === (candidateBytes[wholeBytes]! & mask);
}

function normalizeIp(value: string): string {
  const unwrapped = value.trim().replace(/^\[|\]$/g, "");
  if (unwrapped.toLowerCase().startsWith("::ffff:") && isIP(unwrapped.slice(7)) === 4) {
    return unwrapped.slice(7);
  }
  return unwrapped;
}

function ipBytes(value: string): number[] {
  if (isIP(value) === 4) return value.split(".").map(Number);
  const [leftText, rightText] = value.toLowerCase().split("::");
  const left = leftText ? leftText.split(":").filter(Boolean) : [];
  const right = rightText ? rightText.split(":").filter(Boolean) : [];
  const groups = [
    ...left,
    ...Array(Math.max(0, 8 - left.length - right.length)).fill("0"),
    ...right,
  ].map((group) => Number.parseInt(group || "0", 16));
  return groups.flatMap((group) => [(group >> 8) & 0xff, group & 0xff]);
}
