import { IsIn, ValidateIf } from 'class-validator';
import { LOCALES, type Locale } from '@wafflebase/core/i18n';

/** The body of `PUT /users/me/locale`. */
export class SetLocaleDto {
  /**
   * A supported UI language, or null to follow the browser. The key is
   * required: an empty body is a mistake, not a request to clear it.
   */
  @ValidateIf((_, value) => value !== null)
  @IsIn(LOCALES)
  locale: Locale | null;
}
