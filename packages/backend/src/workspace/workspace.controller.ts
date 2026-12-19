import {
  Controller,
  Get,
  Post,
  Patch,
  Put,
  Delete,
  Param,
  Body,
  Req,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { AuthenticatedRequest } from '../auth/auth.types';
import { WorkspaceService } from './workspace.service';
import {
  CreateWorkspaceDto,
  UpdateWorkspaceDto,
  CreateInviteDto,
  ReorderWorkspacesDto,
} from './workspace.dto';

@Controller()
@UseGuards(JwtAuthGuard)
export class WorkspaceController {
  constructor(private readonly workspaceService: WorkspaceService) {}

  @Post('workspaces')
  async create(
    @Req() req: AuthenticatedRequest,
    @Body() body: CreateWorkspaceDto,
  ) {
    return this.workspaceService.create(Number(req.user.id), body);
  }

  @Get('workspaces')
  async findAll(@Req() req: AuthenticatedRequest) {
    return this.workspaceService.findAllByUser(Number(req.user.id));
  }

  // The caller's own list order. Declared before the `workspaces/:id`
  // routes so `order` is never read as an id.
  @Put('workspaces/order')
  async reorder(
    @Req() req: AuthenticatedRequest,
    @Body() body: ReorderWorkspacesDto,
  ) {
    return this.workspaceService.reorder(
      Number(req.user.id),
      body.workspaceIds,
    );
  }

  @Get('workspaces/:id')
  async findOne(
    @Param('id') id: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.workspaceService.findOne(id, Number(req.user.id));
  }

  @Patch('workspaces/:id')
  async update(
    @Param('id') idOrSlug: string,
    @Req() req: AuthenticatedRequest,
    @Body() body: UpdateWorkspaceDto,
  ) {
    const id = await this.workspaceService.resolveId(idOrSlug);
    return this.workspaceService.update(id, Number(req.user.id), body);
  }

  @Delete('workspaces/:id')
  async remove(
    @Param('id') idOrSlug: string,
    @Req() req: AuthenticatedRequest,
  ) {
    const id = await this.workspaceService.resolveId(idOrSlug);
    return this.workspaceService.remove(id, Number(req.user.id));
  }

  @Delete('workspaces/:id/members/:userId')
  async removeMember(
    @Param('id') idOrSlug: string,
    @Param('userId') userId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    const id = await this.workspaceService.resolveId(idOrSlug);
    return this.workspaceService.removeMember(
      id,
      Number(req.user.id),
      Number(userId),
    );
  }

  @Post('workspaces/:id/invites')
  async createInvite(
    @Param('id') idOrSlug: string,
    @Req() req: AuthenticatedRequest,
    @Body() body: CreateInviteDto,
  ) {
    const id = await this.workspaceService.resolveId(idOrSlug);
    return this.workspaceService.createInvite(
      id,
      Number(req.user.id),
      body,
    );
  }

  @Get('workspaces/:id/invites')
  async findInvites(
    @Param('id') idOrSlug: string,
    @Req() req: AuthenticatedRequest,
  ) {
    const id = await this.workspaceService.resolveId(idOrSlug);
    return this.workspaceService.findInvites(id, Number(req.user.id));
  }

  @Delete('workspaces/:id/invites/:inviteId')
  async revokeInvite(
    @Param('id') idOrSlug: string,
    @Param('inviteId') inviteId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    const id = await this.workspaceService.resolveId(idOrSlug);
    return this.workspaceService.revokeInvite(
      id,
      inviteId,
      Number(req.user.id),
    );
  }

  @Post('invites/:token/accept')
  async acceptInvite(
    @Param('token') token: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.workspaceService.acceptInvite(token, Number(req.user.id));
  }
}
