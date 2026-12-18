import { RequestMethod } from '@nestjs/common';
import {
  HTTP_CODE_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants';
import { CombinedAuthGuard } from '../api-key/combined-auth.guard';
import { ApiKeyWriteScopeGuard } from '../api/v1/api-key-write-scope.guard';
import { WorkspaceScopeGuard } from '../api/v1/workspace-scope.guard';
import type { AuthenticatedRequest } from '../auth/auth.types';
import { OptionalJwtAuthGuard } from '../auth/optional-jwt-auth.guard';
import { FormController } from './form.controller';
import type { FormService } from './form.service';
import type { FormSubmitService } from './form-submit.service';
import { PublicFormController } from './public-form.controller';

/* eslint-disable @typescript-eslint/unbound-method -- reading route metadata */

const WS = 'ws-1';
const DOC = 'form-1';

function route(target: object) {
  return {
    path: Reflect.getMetadata(PATH_METADATA, target) as string,
    method: Reflect.getMetadata(METHOD_METADATA, target) as RequestMethod,
    code: Reflect.getMetadata(HTTP_CODE_METADATA, target) as number | undefined,
  };
}

/** Every throttler-skip key on a class or handler (`@SkipThrottle`). */
function skipKeys(target: object): string[] {
  return (Reflect.getMetadataKeys(target) as unknown[])
    .map(String)
    .filter((key) => key.startsWith('THROTTLER:SKIP'));
}

describe('FormController', () => {
  // Handlers trust the route workspace; the class guards are what scope it
  // and refuse a read-only key's PUT/POST. Assert the mounting.
  it('mounts the v1 guard stack in order', () => {
    expect(Reflect.getMetadata('__guards__', FormController)).toEqual([
      CombinedAuthGuard,
      WorkspaceScopeGuard,
      ApiKeyWriteScopeGuard,
    ]);
    expect(Reflect.getMetadata(PATH_METADATA, FormController)).toBe(
      'api/v1/workspaces/:workspaceId/forms/:documentId',
    );
  });

  it.each([
    ['status', '/', RequestMethod.GET, undefined],
    ['definition', 'definition', RequestMethod.GET, undefined],
    ['replaceDefinition', 'definition', RequestMethod.PUT, undefined],
    ['publish', 'publish', RequestMethod.POST, 200],
    ['setLiveSettings', 'live-settings', RequestMethod.PUT, undefined],
    ['setAccepting', 'accepting', RequestMethod.PUT, undefined],
    ['link', 'link', RequestMethod.POST, 200],
    ['responses', 'responses', RequestMethod.GET, undefined],
  ] as const)('routes %s', (handler, path, method, code) => {
    expect(route(FormController.prototype[handler])).toEqual({
      path,
      method,
      code,
    });
  });

  function setup() {
    const forms = {
      assertForm: jest.fn().mockResolvedValue({ id: DOC }),
      status: jest.fn().mockResolvedValue({ documentId: DOC }),
      getDefinition: jest.fn().mockResolvedValue({ title: 't' }),
      putDefinition: jest.fn().mockResolvedValue({ title: 'saved' }),
      publish: jest.fn().mockResolvedValue({ documentId: DOC }),
      setLiveSettings: jest.fn().mockResolvedValue({ documentId: DOC }),
      setAccepting: jest.fn().mockResolvedValue({ documentId: DOC }),
      link: jest.fn().mockResolvedValue({ documentId: DOC }),
      responses: jest.fn().mockResolvedValue({ rows: [] }),
    };
    const controller = new FormController(forms as unknown as FormService);
    return { forms, controller };
  }

  it('checks the document before answering status', async () => {
    const { forms, controller } = setup();
    await expect(controller.status(WS, DOC)).resolves.toEqual({
      documentId: DOC,
    });
    expect(forms.assertForm).toHaveBeenCalledWith(DOC, WS);
    expect(forms.status).toHaveBeenCalledWith(DOC);
  });

  it('passes definition bodies through untouched', async () => {
    const { forms, controller } = setup();
    const body = { title: 'x', items: [], extra: true };
    await expect(controller.replaceDefinition(WS, DOC, body)).resolves.toEqual({
      title: 'saved',
    });
    expect(forms.putDefinition).toHaveBeenCalledWith(WS, DOC, body);
    await controller.definition(WS, DOC);
    expect(forms.getDefinition).toHaveBeenCalledWith(WS, DOC);
  });

  it('reads sheetId off the link body and the caller id off the request', async () => {
    const { forms, controller } = setup();
    const req = { user: { id: 42 } } as unknown as AuthenticatedRequest;
    await controller.link(WS, DOC, req, { sheetId: 'sheet-1' });
    expect(forms.link).toHaveBeenCalledWith(WS, DOC, 42, 'sheet-1');
    await controller.link(WS, DOC, req, null);
    expect(forms.link).toHaveBeenLastCalledWith(WS, DOC, 42, undefined);
  });

  it('passes live-settings and accepting bodies through untouched', async () => {
    const { forms, controller } = setup();
    const body = { notify: true, timeZone: null };
    await controller.setLiveSettings(WS, DOC, body);
    expect(forms.setLiveSettings).toHaveBeenCalledWith(WS, DOC, body);
    await controller.setAccepting(WS, DOC, { accepting: false });
    expect(forms.setAccepting).toHaveBeenCalledWith(WS, DOC, {
      accepting: false,
    });
  });

  it('passes publish and the raw responses query through', async () => {
    const { forms, controller } = setup();
    await controller.publish(WS, DOC);
    expect(forms.publish).toHaveBeenCalledWith(WS, DOC);
    await controller.responses(WS, DOC, '10', '5');
    expect(forms.responses).toHaveBeenCalledWith(WS, DOC, '10', '5');
  });
});

describe('PublicFormController', () => {
  it('takes an optional session and no workspace guard', () => {
    expect(Reflect.getMetadata('__guards__', PublicFormController)).toEqual([
      OptionalJwtAuthGuard,
    ]);
    expect(Reflect.getMetadata(PATH_METADATA, PublicFormController)).toBe(
      'api/v1/public/forms/:publicId',
    );
  });

  it('routes view and submit, submit answering 202', () => {
    expect(route(PublicFormController.prototype.view)).toEqual({
      path: '/',
      method: RequestMethod.GET,
      code: undefined,
    });
    expect(route(PublicFormController.prototype.submit)).toEqual({
      path: 'responses',
      method: RequestMethod.POST,
      code: 202,
    });
  });

  // The global ThrottlerGuard (app.module.ts) is the per-IP bucket for these
  // anonymous routes; nothing here may opt out of it.
  it('never skips the global throttler', () => {
    expect(skipKeys(PublicFormController)).toEqual([]);
    expect(skipKeys(PublicFormController.prototype.view)).toEqual([]);
    expect(skipKeys(PublicFormController.prototype.submit)).toEqual([]);
  });

  it('passes the caller, body and client IP to the service', async () => {
    const submissions = {
      view: jest.fn().mockResolvedValue({ publicId: 'p' }),
      submit: jest.fn().mockResolvedValue({ accepted: true, seq: 1 }),
    };
    const controller = new PublicFormController(
      submissions as unknown as FormSubmitService,
    );
    const req = { user: { id: 7 }, ip: '10.0.0.1' } as never;
    const body = { answers: { q: 'a' }, version: 2 };
    await expect(controller.submit('p', req, body)).resolves.toEqual({
      accepted: true,
      seq: 1,
    });
    expect(submissions.submit).toHaveBeenCalledWith(
      'p',
      body,
      { id: 7 },
      '10.0.0.1',
    );
    await controller.view('p', { ip: '1.1.1.1' } as never);
    expect(submissions.view).toHaveBeenCalledWith('p', undefined);
  });
});
