import {
  ArrayMaxSize,
  ArrayNotEmpty,
  IsArray,
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  Length,
  IsUUID,
  Matches,
} from 'class-validator';

const WORKSPACE_ROLES = ['member', 'owner'] as const;
export type WorkspaceRole = (typeof WORKSPACE_ROLES)[number];

const SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;

export class CreateWorkspaceDto {
  @IsString()
  @Length(1, 100)
  name: string;
}

export class UpdateWorkspaceDto {
  @IsOptional()
  @IsString()
  @Length(1, 100)
  name?: string;

  @IsOptional()
  @IsString()
  @Matches(SLUG_PATTERN, {
    message:
      'slug must be 1-64 chars: lowercase letters, digits, hyphens, not edge-hyphenated',
  })
  slug?: string;

  /** Turns workspace chat on or off for every member. */
  @IsOptional()
  @IsBoolean()
  chatEnabled?: boolean;
}

/**
 * The caller's full workspace list in the order they want it. The service
 * checks it against their memberships; this only bounds the shape.
 *
 * No `@ArrayUnique`: class-validator runs every decorator even after
 * `@ArrayMaxSize` fails, and its uniqueness check is O(n²) over whatever a
 * 25MB body holds. The service's Set comparison rejects duplicates in O(n).
 */
export class ReorderWorkspacesDto {
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(1000)
  @IsUUID('all', { each: true })
  workspaceIds: string[];
}

export class CreateInviteDto {
  @IsOptional()
  @IsIn(WORKSPACE_ROLES, {
    message: `role must be one of: ${WORKSPACE_ROLES.join(', ')}`,
  })
  role?: WorkspaceRole;

  @IsOptional()
  @IsString()
  @Matches(/^\d+[hd]$/, {
    message: 'expiration must be like "12h" or "7d"',
  })
  expiration?: string;
}
