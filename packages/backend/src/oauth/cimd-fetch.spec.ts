import { promises as dnsPromises } from 'node:dns';
import { CimdFetchError, fetchClientMetadataDocument } from './cimd-fetch';

/** The SSRF guard in front of CIMD fetches. No request leaves the box. */
describe('fetchClientMetadataDocument SSRF guard', () => {
  let lookup: jest.SpyInstance;

  beforeEach(() => {
    lookup = jest.spyOn(dnsPromises, 'lookup');
  });

  afterEach(() => {
    lookup.mockRestore();
  });

  function resolvesTo(...addresses: string[]) {
    lookup.mockResolvedValue(
      addresses.map((address) => ({
        address,
        family: address.includes(':') ? 6 : 4,
      })) as never,
    );
  }

  it('refuses plain http', async () => {
    await expect(
      fetchClientMetadataDocument('http://client.example/meta.json'),
    ).rejects.toBeInstanceOf(CimdFetchError);
    expect(lookup).not.toHaveBeenCalled();
  });

  it.each([
    'https://127.0.0.1/meta.json',
    'https://10.1.2.3/meta.json',
    'https://169.254.169.254/latest/meta-data',
    'https://[::1]/meta.json',
    'https://[fd00::1]/meta.json',
  ])('refuses the private literal %s', async (url) => {
    await expect(fetchClientMetadataDocument(url)).rejects.toThrow(
      /private address/,
    );
  });

  it.each([
    ['loopback', '127.0.0.1'],
    ['RFC 1918', '192.168.1.10'],
    ['link-local', '169.254.169.254'],
    ['unique local', 'fd12:3456::1'],
    ['IPv4-mapped loopback', '::ffff:127.0.0.1'],
  ])('refuses a name resolving to %s', async (_label, address) => {
    resolvesTo(address);
    await expect(
      fetchClientMetadataDocument('https://client.example/meta.json'),
    ).rejects.toThrow(/private address/);
  });

  it('refuses when any one of several addresses is private', async () => {
    resolvesTo('93.184.216.34', '10.0.0.1');
    await expect(
      fetchClientMetadataDocument('https://client.example/meta.json'),
    ).rejects.toThrow(/private address/);
  });

  it('refuses names blocked outright', async () => {
    resolvesTo('93.184.216.34');
    await expect(
      fetchClientMetadataDocument('https://metadata.google.internal/x'),
    ).rejects.toThrow(/private address/);
  });

  it('reports an unresolvable host', async () => {
    lookup.mockRejectedValue(new Error('ENOTFOUND'));
    await expect(
      fetchClientMetadataDocument('https://nowhere.example/meta.json'),
    ).rejects.toThrow(/could not be resolved/);
  });
});
