import {
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';

/** `POST …/channels/:channelId/typing`. No thread root: the channel itself. */
export class TypingDto {
  @IsOptional()
  @IsString()
  @MaxLength(200)
  threadRootId?: string;
}

/** `PUT /chat/presence`: a state change or a heartbeat of one connection. */
export class ReportPresenceDto {
  @IsUUID()
  connectionId!: string;

  @IsIn(['active', 'away'], { message: 'state must be one of: active, away' })
  state!: 'active' | 'away';
}

/** `PUT /chat/presence/away`: "Set yourself away" on or off. */
export class SetAwayDto {
  @IsBoolean()
  away!: boolean;
}
