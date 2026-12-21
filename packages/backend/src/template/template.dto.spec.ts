import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { BrowseTemplatesDto, PublishTemplateDto } from './template.dto';

async function hasCategoryError(
  cls: typeof PublishTemplateDto | typeof BrowseTemplatesDto,
  category: unknown,
): Promise<boolean> {
  const dto = plainToInstance(cls, { scope: 'public', category });
  const errors = await validate(dto);
  return errors.some((e) => e.property === 'category');
}

describe('template DTO category', () => {
  it('accepts a top and a top/leaf slug on publish', async () => {
    expect(await hasCategoryError(PublishTemplateDto, 'work')).toBe(false);
    expect(await hasCategoryError(PublishTemplateDto, 'work/meeting')).toBe(
      false,
    );
  });

  it('refuses a v1 label and an unknown slug on publish', async () => {
    // Writes are slug-only: accepting a label here would keep writing the
    // vocabulary the data migration just retired.
    expect(await hasCategoryError(PublishTemplateDto, 'Business')).toBe(true);
    expect(await hasCategoryError(PublishTemplateDto, 'work/unknown')).toBe(
      true,
    );
  });

  it('accepts slugs and v1 labels on browse, nothing else', async () => {
    expect(await hasCategoryError(BrowseTemplatesDto, 'finance/budget')).toBe(
      false,
    );
    expect(
      await hasCategoryError(BrowseTemplatesDto, 'Project management'),
    ).toBe(false);
    expect(await hasCategoryError(BrowseTemplatesDto, 'Gardening')).toBe(true);
  });
});

describe('template DTO locale', () => {
  async function hasLocaleError(
    cls: typeof PublishTemplateDto | typeof BrowseTemplatesDto,
    locale: unknown,
  ): Promise<boolean> {
    const dto = plainToInstance(cls, { scope: 'public', locale });
    const errors = await validate(dto);
    return errors.some((e) => e.property === 'locale');
  }

  it('accepts en and ko, and omission, on publish and browse', async () => {
    for (const cls of [PublishTemplateDto, BrowseTemplatesDto]) {
      expect(await hasLocaleError(cls, 'en')).toBe(false);
      expect(await hasLocaleError(cls, 'ko')).toBe(false);
      expect(await hasLocaleError(cls, undefined)).toBe(false);
    }
  });

  it('refuses any other locale', async () => {
    for (const cls of [PublishTemplateDto, BrowseTemplatesDto]) {
      expect(await hasLocaleError(cls, 'ja')).toBe(true);
      expect(await hasLocaleError(cls, 'en-US')).toBe(true);
      expect(await hasLocaleError(cls, '')).toBe(true);
    }
  });
});
