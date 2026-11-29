// Which network addresses a public website can never live at. One list for everything the engine fetches or browses
// (the drop pipeline in site.mjs and the team's private browser in browser.mjs), so a fix here protects both.
import dns from 'node:dns';
import net from 'node:net';

const v4 = (ip) => ip.split('.').reduce((n, x) => n * 256 + Number(x), 0);
// [first address, prefix length]: loopback, private, link-local, shared, test and documentation ranges, and everything from multicast up
const BLOCKED_V4 = [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4]].map(([a, p]) => [v4(a), p]);

const privateV4 = (ip) => { const n = v4(ip); return BLOCKED_V4.some(([base, bits]) => Math.floor(n / 2 ** (32 - bits)) === Math.floor(base / 2 ** (32 - bits))); };

/** The eight 16-bit groups of an IPv6 address, or null. Handles "::" and a dotted IPv4 tail ("::ffff:127.0.0.1"). */
function groups6(ip) {
  let s = ip.toLowerCase().split('%')[0];
  const tail = /(\d+\.\d+\.\d+\.\d+)$/.exec(s);
  if (tail) { if (!net.isIPv4(tail[1])) return null; const n = v4(tail[1]); s = s.slice(0, -tail[1].length) + ((n >>> 16) & 0xffff).toString(16) + ':' + (n & 0xffff).toString(16); }
  const [head, rest, ...more] = s.split('::');
  if (more.length) return null;
  const a = head ? head.split(':') : [], b = rest === undefined ? null : (rest ? rest.split(':') : []);
  const fill = b === null ? 0 : 8 - a.length - b.length;
  if (fill < 0 || (b === null && a.length !== 8)) return null;
  const all = [...a, ...Array(fill).fill('0'), ...(b ?? [])].map((x) => parseInt(x, 16));
  return all.length === 8 && all.every((x) => Number.isInteger(x) && x >= 0 && x <= 0xffff) ? all : null;
}

const embedded = (hi, lo) => `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;

/** True when `ip` is not an address on the public internet. Anything it cannot read counts as not public. */
export function isPrivateAddress(ip) {
  const s = String(ip ?? '');
  if (net.isIPv4(s)) return privateV4(s);
  if (!net.isIPv6(s)) return true;
  const g = groups6(s);
  if (!g) return true;
  if (g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff) return privateV4(embedded(g[6], g[7]));            // ::ffff:a.b.c.d (also written ::ffff:7f00:1)
  if (g.slice(0, 6).every((x) => x === 0)) return g[6] === 0 && g[7] <= 1 ? true : privateV4(embedded(g[6], g[7]));   // ::, ::1 and the old ::a.b.c.d form
  if (g[0] === 0x64 && g[1] === 0xff9b && g.slice(2, 6).every((x) => x === 0)) return privateV4(embedded(g[6], g[7]));  // NAT64: 64:ff9b::a.b.c.d
  if (g[0] === 0x2002) return privateV4(embedded(g[1], g[2]));                                                       // 6to4 carries an IPv4 address
  if (g[0] === 0x2001 && (g[1] === 0 || g[1] === 0xdb8)) return true;                                               // Teredo and documentation
  return (g[0] & 0xfe00) === 0xfc00 || (g[0] & 0xffc0) === 0xfe80 || (g[0] & 0xffc0) === 0xfec0 || (g[0] & 0xff00) === 0xff00;   // unique-local, link-local, site-local, multicast
}

/**
 * A `lookup` for http(s).request: the name is resolved here and the address that is connected to is the one that was checked, so a DNS
 * answer cannot change between the check and the connection (DNS rebinding).
 */
export function publicLookup(hostname, options, callback) {
  const opts = typeof options === 'function' ? {} : options ?? {};
  const done = typeof options === 'function' ? options : callback;
  dns.lookup(hostname, { ...opts, all: true }, (err, addrs) => {
    if (err) return done(err);
    if (!addrs.length || addrs.some((a) => isPrivateAddress(a.address))) return done(Object.assign(new Error('that address is not a public website'), { code: 'EPRIVATE' }));
    return opts.all ? done(null, addrs) : done(null, addrs[0].address, addrs[0].family);
  });
}
