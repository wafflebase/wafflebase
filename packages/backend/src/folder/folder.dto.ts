import { IsOptional, IsString, IsUUID, Length } from 'class-validator';

export class CreateFolderDto {
  @IsString()
  @Length(1, 200)
  name: string;

  @IsOptional()
  @IsUUID()
  parentId?: string;
}

export class UpdateFolderDto {
  @IsOptional()
  @IsString()
  @Length(1, 200)
  name?: string;

  // `undefined` = leave parent unchanged; explicit `null` = move to workspace
  // root. `@IsOptional()` skips validation for both null and undefined, so a
  // null reaches the controller and is handled there.
  @IsOptional()
  @IsUUID()
  parentId?: string | null;
}

/**
 * The web route's update, which can also change the workspace. `/api/v1`
 * takes {@link UpdateFolderDto}: a key is bound to one workspace, so
 * `workspaceId` has no meaning there.
 */
export class MoveFolderDto extends UpdateFolderDto {
  @IsOptional()
  @IsUUID()
  workspaceId?: string;
}
