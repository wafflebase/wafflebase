import { Module } from '@nestjs/common';
import { OAuthModule } from '../oauth/oauth.module';

/** Remote MCP server at `POST /mcp`. See docs/design/remote-mcp.md. */
@Module({
  imports: [OAuthModule],
})
export class McpModule {}
