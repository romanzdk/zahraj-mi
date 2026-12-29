/** One home or phone gets a whole IPv6 /64, so its addresses count as one. */
export function network(ip: string): string {
  if (!ip.includes(":")) return ip;
  return [...ip.split("::")[0].split(":"), "0", "0", "0", "0"].slice(0, 4).join(":");
}
