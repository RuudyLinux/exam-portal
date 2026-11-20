import type { NetworkInterfaceInfo } from 'node:os';

export interface NetIface {
  name: string;
  address: string;
  netmask: string;
  mac: string;
}

export type CheckLevel = 'ok' | 'info' | 'warn' | 'error';
export interface NetCheck {
  level: CheckLevel;
  message: string;
}

export interface NetworkConfig {
  bindIp: string;
  publicHost: string;
  publicPort: number;
  secure: boolean;
}

export interface NetworkReport {
  interfaces: NetIface[];
  studentUrl: string;
  checks: NetCheck[];
}

const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
const isIpv4 = (s: string): boolean => {
  const m = IPV4.exec(s);
  return !!m && m.slice(1).every((n) => Number(n) <= 255);
};

/** The addresses a lab machine could actually reach: IPv4, not loopback. */
export function usableInterfaces(all: NodeJS.Dict<NetworkInterfaceInfo[]>): NetIface[] {
  const out: NetIface[] = [];
  for (const [name, list] of Object.entries(all)) {
    for (const i of list ?? []) {
      if (i.family === 'IPv4' && !i.internal) {
        out.push({ name, address: i.address, netmask: i.netmask, mac: i.mac });
      }
    }
  }
  return out;
}

export function studentUrl(
  cfg: Pick<NetworkConfig, 'publicHost' | 'publicPort' | 'secure'>,
): string {
  const scheme = cfg.secure ? 'https' : 'http';
  const defaultPort = cfg.secure ? 443 : 80;
  return `${scheme}://${cfg.publicHost}${cfg.publicPort === defaultPort ? '' : `:${cfg.publicPort}`}`;
}

/**
 * Looks at the configured addresses against the machine's real network
 * interfaces and says, in plain terms, what would stop a lab machine reaching
 * the server. It cannot tell whether an address is static or from DHCP, so the
 * checklist still tells the technician to pin it.
 */
export function analyseNetwork(cfg: NetworkConfig, interfaces: NetIface[]): NetworkReport {
  const checks: NetCheck[] = [];
  const addresses = new Set(interfaces.map((i) => i.address));
  const host = cfg.publicHost.trim();

  if (interfaces.length === 0) {
    checks.push({
      level: 'error',
      message: 'This machine has no network connection. Lab computers cannot reach it.',
    });
  }

  if (['localhost', '127.0.0.1', '::1', '0.0.0.0', ''].includes(host)) {
    checks.push({
      level: 'error',
      message: `PUBLIC_HOST is "${host}", which only this machine can use. Set it to the server's LAN address${
        interfaces.length ? `, for example ${interfaces[0]!.address}` : ''
      }.`,
    });
  } else if (isIpv4(host)) {
    checks.push(
      addresses.has(host)
        ? { level: 'ok', message: `PUBLIC_HOST ${host} is an address of this machine.` }
        : {
            level: 'warn',
            message: `PUBLIC_HOST ${host} is not an address of this machine. That is only correct if another device forwards to it.`,
          },
    );
  } else {
    checks.push({
      level: 'info',
      message: `PUBLIC_HOST is the name "${host}". Every lab machine must resolve it (DNS or hosts file); a plain IP address avoids that dependency.`,
    });
  }

  if (cfg.bindIp !== '0.0.0.0' && cfg.bindIp !== '::') {
    if (!addresses.has(cfg.bindIp) && !['127.0.0.1', 'localhost'].includes(cfg.bindIp)) {
      checks.push({
        level: 'error',
        message: `SERVER_BIND_IP ${cfg.bindIp} is not an address of this machine, so the server cannot listen there.`,
      });
    } else if (['127.0.0.1', 'localhost'].includes(cfg.bindIp)) {
      checks.push({
        level: 'error',
        message:
          'SERVER_BIND_IP is the loopback address, so only this machine can connect. Use the LAN address or 0.0.0.0.',
      });
    } else if (isIpv4(host) && host !== cfg.bindIp) {
      checks.push({
        level: 'warn',
        message: `The server listens on ${cfg.bindIp} but students are told to use ${host}.`,
      });
    }
  }

  const linkLocal = interfaces.filter((i) => i.address.startsWith('169.254.'));
  if (linkLocal.length > 0) {
    checks.push({
      level: 'warn',
      message: `${linkLocal.map((i) => i.address).join(', ')} is a self-assigned address: the adapter could not get one from the network. Check the cable or DHCP.`,
    });
  }

  if (interfaces.length > 1) {
    checks.push({
      level: 'info',
      message: `This machine has ${interfaces.length} network addresses. Make sure PUBLIC_HOST is the one on the lab network.`,
    });
  }

  if (cfg.secure) {
    checks.push({
      level: 'info',
      message:
        'Secure cookies are on, so the site must be served over HTTPS. Safe Exam Browser needs the certificate to be trusted or pinned.',
    });
  }

  return { interfaces, studentUrl: studentUrl(cfg), checks };
}
