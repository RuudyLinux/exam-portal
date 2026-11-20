import { describe, expect, it } from 'vitest';
import { analyseNetwork, studentUrl, usableInterfaces, type NetIface } from './network';

const nic = (address: string, name = 'eth0'): NetIface => ({
  name,
  address,
  netmask: '255.255.255.0',
  mac: '00:00:00:00:00:00',
});
const cfg = { bindIp: '0.0.0.0', publicHost: '192.168.1.100', publicPort: 3000, secure: false };
const levels = (r: ReturnType<typeof analyseNetwork>) => r.checks.map((c) => c.level);

describe('usableInterfaces', () => {
  it('keeps external IPv4 addresses only', () => {
    const out = usableInterfaces({
      lo: [
        {
          address: '127.0.0.1',
          netmask: '255.0.0.0',
          family: 'IPv4',
          mac: '',
          internal: true,
          cidr: null,
        },
      ],
      eth0: [
        {
          address: '192.168.1.100',
          netmask: '255.255.255.0',
          family: 'IPv4',
          mac: 'aa',
          internal: false,
          cidr: null,
        },
        {
          address: 'fe80::1',
          netmask: 'ffff::',
          family: 'IPv6',
          mac: 'aa',
          internal: false,
          cidr: null,
          scopeid: 0,
        },
      ],
    });
    expect(out.map((i) => i.address)).toEqual(['192.168.1.100']);
  });
});

describe('studentUrl', () => {
  it('includes the port unless it is the scheme default', () => {
    expect(studentUrl({ publicHost: '10.0.0.5', publicPort: 3000, secure: false })).toBe(
      'http://10.0.0.5:3000',
    );
    expect(studentUrl({ publicHost: '10.0.0.5', publicPort: 80, secure: false })).toBe(
      'http://10.0.0.5',
    );
    expect(studentUrl({ publicHost: 'exam.lab', publicPort: 443, secure: true })).toBe(
      'https://exam.lab',
    );
    expect(studentUrl({ publicHost: 'exam.lab', publicPort: 80, secure: true })).toBe(
      'https://exam.lab:80',
    );
  });
});

describe('analyseNetwork', () => {
  it('is clean for a LAN address that belongs to this machine', () => {
    const r = analyseNetwork(cfg, [nic('192.168.1.100')]);
    expect(levels(r)).toEqual(['ok']);
    expect(r.studentUrl).toBe('http://192.168.1.100:3000');
  });

  it.each(['localhost', '127.0.0.1', '0.0.0.0', ''])('rejects %s as the public host', (host) => {
    const r = analyseNetwork({ ...cfg, publicHost: host }, [nic('192.168.1.100')]);
    expect(levels(r)).toContain('error');
    expect(r.checks.find((c) => c.level === 'error')!.message).toContain('192.168.1.100');
  });

  it('warns about an address that is not this machine, and informs about a name', () => {
    expect(
      levels(analyseNetwork({ ...cfg, publicHost: '10.9.9.9' }, [nic('192.168.1.100')])),
    ).toContain('warn');
    const named = analyseNetwork({ ...cfg, publicHost: 'exam.lab' }, [nic('192.168.1.100')]);
    expect(levels(named)).toEqual(['info']);
    expect(named.checks[0]!.message).toMatch(/resolve/);
  });

  it('errors when the server is told to bind an address it does not have', () => {
    const r = analyseNetwork({ ...cfg, bindIp: '192.168.9.9' }, [nic('192.168.1.100')]);
    expect(r.checks.some((c) => c.level === 'error' && /cannot listen/.test(c.message))).toBe(true);
  });

  it('errors when binding loopback, since no lab machine could connect', () => {
    const r = analyseNetwork({ ...cfg, bindIp: '127.0.0.1' }, [nic('192.168.1.100')]);
    expect(r.checks.some((c) => c.level === 'error' && /loopback/.test(c.message))).toBe(true);
  });

  it('warns when the server binds one address and students are sent to another', () => {
    const r = analyseNetwork({ ...cfg, bindIp: '192.168.1.101', publicHost: '192.168.1.100' }, [
      nic('192.168.1.100'),
      nic('192.168.1.101', 'eth1'),
    ]);
    expect(
      r.checks.some((c) => c.level === 'warn' && /listens on 192.168.1.101/.test(c.message)),
    ).toBe(true);
  });

  it('errors with no network at all', () => {
    expect(levels(analyseNetwork(cfg, []))).toContain('error');
  });

  it('flags a self-assigned address as a failed DHCP lease', () => {
    const r = analyseNetwork({ ...cfg, publicHost: '169.254.3.4' }, [nic('169.254.3.4')]);
    expect(r.checks.some((c) => c.level === 'warn' && /DHCP/.test(c.message))).toBe(true);
  });

  it('points out when there are several adapters to choose between', () => {
    const r = analyseNetwork(cfg, [nic('192.168.1.100'), nic('10.0.0.5', 'wifi')]);
    expect(r.checks.some((c) => c.level === 'info' && /2 network addresses/.test(c.message))).toBe(
      true,
    );
  });

  it('notes the certificate requirement when secure cookies are on', () => {
    const r = analyseNetwork({ ...cfg, secure: true }, [nic('192.168.1.100')]);
    expect(r.checks.some((c) => /HTTPS/.test(c.message))).toBe(true);
  });
});
