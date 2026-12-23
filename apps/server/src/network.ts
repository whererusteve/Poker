import { networkInterfaces } from 'node:os';

/** Made by Docker, virtual machines and VPNs: other devices on the Wi-Fi can't use these. */
const VIRTUAL = /^(docker|br-|veth|virbr|vmnet|vboxnet|utun|tun|tap|tailscale|wg|zt)|vEthernet|VirtualBox|VMware/i;

/** This computer's addresses on the home network, the likeliest one first. */
export function homeAddresses(interfaces = networkInterfaces()): string[] {
  const found: string[] = [];
  for (const [name, list] of Object.entries(interfaces)) {
    if (VIRTUAL.test(name)) continue;
    // 169.254 is what a device gives itself when it isn't really connected.
    for (const a of list ?? []) if (a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.')) found.push(a.address);
  }
  const rank = (a: string) => (a.startsWith('192.168.') ? 0 : a.startsWith('10.') ? 1 : 2);
  return found.sort((a, b) => rank(a) - rank(b));
}

export function isLoopback(address: string | undefined): boolean {
  return address !== undefined && /^(::ffff:)?127\.|^::1$/.test(address);
}
