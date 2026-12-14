import {
  authorizationServerMetadata,
  protectedResourceMetadata,
} from './oauth-metadata.controller';
import {
  frontendOrigin,
  mcpResourceUrl,
  oauthIssuer,
  protectedResourceMetadataUrl,
  publicApiUrl,
} from './oauth-config';

describe('OAuth discovery metadata', () => {
  const savedEnv = { ...process.env };

  beforeEach(() => {
    process.env = { ...savedEnv, PUBLIC_API_URL: 'https://api.example.com/' };
  });

  afterAll(() => {
    process.env = savedEnv;
  });

  it('serves RFC 9728 protected resource metadata', () => {
    expect(protectedResourceMetadata()).toEqual({
      resource: 'https://api.example.com/mcp',
      authorization_servers: ['https://api.example.com'],
      scopes_supported: ['read', 'write'],
      bearer_methods_supported: ['header'],
      resource_name: 'Wafflebase',
    });
  });

  it('serves RFC 8414 authorization server metadata', () => {
    const meta = authorizationServerMetadata();
    expect(meta).toMatchObject({
      issuer: 'https://api.example.com',
      authorization_endpoint: 'https://api.example.com/oauth/authorize',
      token_endpoint: 'https://api.example.com/oauth/token',
      registration_endpoint: 'https://api.example.com/oauth/register',
      revocation_endpoint: 'https://api.example.com/oauth/revoke',
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: [
        'none',
        'client_secret_post',
        'client_secret_basic',
      ],
      scopes_supported: ['read', 'write'],
      client_id_metadata_document_supported: true,
      authorization_response_iss_parameter_supported: true,
    });
  });
});

describe('oauth-config', () => {
  it('prefers PUBLIC_API_URL, then WAFFLEBASE_API_ORIGIN, then the callback', () => {
    expect(publicApiUrl({ PUBLIC_API_URL: 'https://a.example/api/' })).toBe(
      'https://a.example/api',
    );
    expect(
      publicApiUrl({
        WAFFLEBASE_API_ORIGIN: 'https://b.example/ignored',
        GITHUB_CALLBACK_URL: 'https://c.example/auth/github/callback',
      }),
    ).toBe('https://b.example');
    expect(
      publicApiUrl({
        GITHUB_CALLBACK_URL: 'https://c.example/auth/github/callback',
      }),
    ).toBe('https://c.example');
    expect(publicApiUrl({ PORT: '4000' })).toBe('http://localhost:4000');
  });

  it('derives issuer, resource and metadata URL from one base', () => {
    const env = { PUBLIC_API_URL: 'https://a.example' };
    expect(oauthIssuer(env)).toBe('https://a.example');
    expect(mcpResourceUrl(env)).toBe('https://a.example/mcp');
    expect(protectedResourceMetadataUrl(env)).toBe(
      'https://a.example/.well-known/oauth-protected-resource/mcp',
    );
  });

  it('reads the frontend origin', () => {
    expect(frontendOrigin({ FRONTEND_URL: 'https://app.example.com/' })).toBe(
      'https://app.example.com',
    );
  });
});
