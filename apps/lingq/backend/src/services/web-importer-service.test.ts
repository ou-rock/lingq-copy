import { describe, expect, it } from 'vitest';
import {
  fetchWebpage,
  isBlockedIpAddress,
  validateContentType,
  validateUrl,
} from './web-importer-service';

describe('web importer outbound request security', () => {
  it.each([
    '0.0.0.0',
    '10.1.2.3',
    '100.64.0.1',
    '127.0.0.1',
    '169.254.169.254',
    '172.16.0.1',
    '192.168.1.1',
    '::',
    '::1',
    '::ffff:192.168.1.1',
    'fc00::1',
    'fe80::1',
  ])('blocks local or non-public IP address %s', (address) => {
    expect(isBlockedIpAddress(address)).toBe(true);
  });

  it.each([
    '1.1.1.1',
    '8.8.8.8',
    '2001:4860:4860::8888',
    '2606:4700:4700::1111',
  ])('allows public IP address %s', (address) => {
    expect(isBlockedIpAddress(address)).toBe(false);
  });

  it.each([
    'file:///etc/passwd',
    'http://localhost/admin',
    'http://127.0.0.1:3001/health',
    'http://2130706433/health',
    'http://169.254.169.254/latest/meta-data/',
    'http://[::1]/health',
    'http://[fc00::1]/',
    'https://user:password@example.com/',
  ])('rejects an unsafe URL before opening a socket: %s', (url) => {
    expect(() => validateUrl(url)).toThrow();
  });

  it('accepts an ordinary public HTTPS URL', () => {
    expect(() => validateUrl('https://example.com/article?id=1')).not.toThrow();
  });

  it('rejects loopback asynchronously without making a request', async () => {
    await expect(fetchWebpage('http://127.0.0.1:3001/health')).rejects.toThrow(
      '不能导入本机或局域网地址'
    );
  });

  it('accepts HTML content types and rejects non-HTML responses', () => {
    expect(() => validateContentType('text/html; charset=utf-8')).not.toThrow();
    expect(() => validateContentType('application/xhtml+xml')).not.toThrow();
    expect(() => validateContentType('application/json')).toThrow('仅支持导入 HTML 网页');
  });
});
