import { IsString, Length } from 'class-validator';

/** The body of `DELETE /users/me`. */
export class DeleteAccountDto {
  /**
   * The account's email address, typed by the user in the confirm dialog.
   * Required so that no single stray request — a replayed call, a script
   * holding a session — can delete an account on its own.
   */
  @IsString()
  @Length(1, 320)
  confirmation: string;
}
