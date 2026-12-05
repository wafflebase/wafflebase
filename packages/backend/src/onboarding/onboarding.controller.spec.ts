import { BadRequestException, ValidationPipe } from '@nestjs/common';
import type { AuthenticatedRequest } from '../auth/auth.types';
import { OnboardingController } from './onboarding.controller';
import { OnboardingPatchDto } from './onboarding.dto';
import type { OnboardingService } from './onboarding.service';

/** The global pipe exactly as `main.ts` configures it. */
const pipe = new ValidationPipe({
  whitelist: true,
  forbidNonWhitelisted: true,
  transform: true,
  transformOptions: { enableImplicitConversion: false },
});

function validateBody(body: unknown) {
  return pipe.transform(body, {
    type: 'body',
    metatype: OnboardingPatchDto,
  }) as Promise<OnboardingPatchDto>;
}

describe('OnboardingController', () => {
  const state = {
    useCase: null,
    prompted: false,
    checklistDismissed: false,
    checklist: {
      createdDocument: false,
      invitedTeammate: false,
      sentMessage: false,
      usedTemplate: false,
    },
  };
  const service = {
    get: jest.fn(() => Promise.resolve(state)),
    update: jest.fn(() => Promise.resolve(state)),
  };
  const controller = new OnboardingController(
    service as unknown as OnboardingService,
  );
  const req = { user: { id: '7' } } as unknown as AuthenticatedRequest;

  it('reads the signed-in user', async () => {
    await expect(controller.get(req)).resolves.toBe(state);
    expect(service.get).toHaveBeenCalledWith(7);
  });

  it('updates the signed-in user', async () => {
    await controller.update(req, { skipPrompt: true });
    expect(service.update).toHaveBeenCalledWith(7, { skipPrompt: true });
  });
});

describe('OnboardingPatchDto', () => {
  it.each(['team', 'class', 'personal', 'other'])(
    'accepts the use case %s',
    async (useCase) => {
      await expect(validateBody({ useCase })).resolves.toEqual({ useCase });
    },
  );

  it('accepts the skip and dismiss flags', async () => {
    await expect(
      validateBody({ skipPrompt: true, dismissChecklist: true }),
    ).resolves.toEqual({ skipPrompt: true, dismissChecklist: true });
  });

  it('accepts an empty body', async () => {
    await expect(validateBody({})).resolves.toEqual({});
  });

  it('answers 400 for an unknown use case', async () => {
    await expect(validateBody({ useCase: 'astronaut' })).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('answers 400 for a non-boolean flag', async () => {
    await expect(
      validateBody({ dismissChecklist: 'yes' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('answers 400 for an unknown key', async () => {
    await expect(
      validateBody({ onboardingTemplateUsedAt: '2026-01-01' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
