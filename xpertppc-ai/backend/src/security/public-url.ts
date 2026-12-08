import { isIP } from 'node:net';

const BLOCKED_HOSTS = new Set(['localhost', 'localhost.localdomain', 'metadata.google.internal']);

export class UnsafeUrlError extends Error {}

/**
 * Rejects anything an audit could use to reach this machine, the private network,
 * or a cloud metadata service. DNS rebinding is checked again by OpenSEO.
 */
export function assertPublicUrl(input: string): URL {
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    throw new UnsafeUrlError('Enter a full URL, including https://.');
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new UnsafeUrlError('Only http and https addresses can be audited.');
  }
  if (url.username || url.password) {
    throw new UnsafeUrlError('Remove the username and password from the URL.');
  }

  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (BLOCKED_HOSTS.has(host) || host.endsWith('.local') || host.endsWith('.internal')) {
    throw new UnsafeUrlError('That address is on a private network and cannot be audited.');
  }

  if (isIP(host) && isPrivateIp(host)) {
    throw new UnsafeUrlError('That address is on a private network and cannot be audited.');
  }

  return url;
}

function isPrivateIp(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length === 4 && parts.every((part) => part >= 0 && part <= 255)) {
    const [a, b] = parts;
    return (
      a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127)
    );
  }
  const normalized = ip.toLowerCase();
  return normalized === '::1' || normalized.startsWith('fc') || normalized.startsWith('fd') || normalized.startsWith('fe80');
}
