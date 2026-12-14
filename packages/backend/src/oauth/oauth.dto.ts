import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';

/** `POST /oauth/authorize/decision` (docs/design/remote-mcp.md). */
export class ConsentDecisionDto {
  @IsString()
  @MaxLength(200)
  requestId!: string;

  @IsBoolean()
  approve!: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  workspaceId?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(2)
  @IsIn(['read', 'write'], { each: true })
  scopes?: string[];
}
