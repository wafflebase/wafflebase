import { Module } from '@nestjs/common';
import { ApiKeyModule } from '../api-key/api-key.module';
import { OAuthModule } from '../oauth/oauth.module';
import { McpAuthGuard } from './mcp-auth.guard';
import { MCP_V1_BASE_URL, McpController } from './mcp.controller';
import { defaultV1BaseUrl } from './mcp-url';

/** Remote MCP server at `POST /mcp`. See docs/design/remote-mcp.md. */
@Module({
  imports: [OAuthModule, ApiKeyModule],
  controllers: [McpController],
  providers: [
    McpAuthGuard,
    { provide: MCP_V1_BASE_URL, useFactory: defaultV1BaseUrl },
  ],
})
export class McpModule {}
