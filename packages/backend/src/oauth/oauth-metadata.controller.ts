import { Controller, Get, Header } from '@nestjs/common';
import { OAUTH_SCOPES, mcpResourceUrl, oauthIssuer } from './oauth-config';

/** RFC 9728 protected resource metadata for the MCP server. */
export function protectedResourceMetadata() {
  return {
    resource: mcpResourceUrl(),
    authorization_servers: [oauthIssuer()],
    scopes_supported: [...OAUTH_SCOPES],
    bearer_methods_supported: ['header'],
    resource_name: 'Wafflebase',
  };
}

/** RFC 8414 authorization server metadata. */
export function authorizationServerMetadata() {
  const issuer = oauthIssuer();
  const authMethods = ['none', 'client_secret_post', 'client_secret_basic'];
  return {
    issuer,
    authorization_endpoint: `${issuer}/oauth/authorize`,
    token_endpoint: `${issuer}/oauth/token`,
    registration_endpoint: `${issuer}/oauth/register`,
    revocation_endpoint: `${issuer}/oauth/revoke`,
    response_types_supported: ['code'],
    response_modes_supported: ['query'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: authMethods,
    revocation_endpoint_auth_methods_supported: authMethods,
    scopes_supported: [...OAUTH_SCOPES],
    client_id_metadata_document_supported: true,
    authorization_response_iss_parameter_supported: true,
  };
}

/**
 * Discovery documents. Public, cacheable and readable cross-origin: a
 * browser-based MCP client fetches them before it has any credential.
 */
@Controller('.well-known')
export class OAuthMetadataController {
  @Get(['oauth-protected-resource', 'oauth-protected-resource/mcp'])
  @Header('Access-Control-Allow-Origin', '*')
  @Header('Cache-Control', 'public, max-age=3600')
  protectedResource() {
    return protectedResourceMetadata();
  }

  @Get('oauth-authorization-server')
  @Header('Access-Control-Allow-Origin', '*')
  @Header('Cache-Control', 'public, max-age=3600')
  authorizationServer() {
    return authorizationServerMetadata();
  }
}
