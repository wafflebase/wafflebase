import { IsNotEmpty, IsString } from 'class-validator';

/** Body of `POST /demo/copy` (docs/design/onboarding.md §5). */
export class DemoCopyDto {
  /** Share token of the homepage demo document to copy. */
  @IsString()
  @IsNotEmpty()
  token: string;

  /** Destination workspace, by id or slug. */
  @IsString()
  @IsNotEmpty()
  workspaceId: string;
}
