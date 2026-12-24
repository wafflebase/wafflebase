// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { parseTransition, slideTransition } from '../../../src/import/pptx/transition-map';
import { transitionToXml } from '../../../src/export/pptx/animation';
import { ImportReport } from '../../../src/import/pptx/report';
import { child, parseXml } from '../../../src/import/pptx/xml';

/** Build a document from XML and pull the first `<p:transition>` element. */
function parseTransitionEl(xml: string): Element | undefined {
  const doc = parseXml(xml);
  return child(doc.documentElement, 'transition') ?? undefined;
}

const P_NS = 'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';

describe('parseTransition', () => {
  it('returns undefined when transitionEl is undefined', () => {
    const report = new ImportReport();
    expect(parseTransition(undefined, report)).toBeUndefined();
    expect(report.transitionsApproximated).toBe(0);
  });

  it('maps <p:fade> with spd="slow" → { type: "fade", durationMs: 1000 }', () => {
    const el = parseTransitionEl(
      `<p:sld ${P_NS}><p:transition spd="slow"><p:fade/></p:transition></p:sld>`,
    );
    const report = new ImportReport();
    const result = parseTransition(el, report);
    expect(result).toEqual({ type: 'fade', durationMs: 1000 });
    expect(report.transitionsApproximated).toBe(0);
  });

  it('maps <p:fade> with no spd → durationMs 500 (default med)', () => {
    const el = parseTransitionEl(
      `<p:sld ${P_NS}><p:transition><p:fade/></p:transition></p:sld>`,
    );
    const report = new ImportReport();
    const result = parseTransition(el, report);
    expect(result).toEqual({ type: 'fade', durationMs: 500 });
  });

  it('maps <p:fade> with spd="fast" → durationMs 250', () => {
    const el = parseTransitionEl(
      `<p:sld ${P_NS}><p:transition spd="fast"><p:fade/></p:transition></p:sld>`,
    );
    const report = new ImportReport();
    const result = parseTransition(el, report);
    expect(result).toEqual({ type: 'fade', durationMs: 250 });
  });

  it('maps <p:push dir="r"> → type "push" from the left (dir is the way it moves)', () => {
    const el = parseTransitionEl(
      `<p:sld ${P_NS}><p:transition><p:push dir="r"/></p:transition></p:sld>`,
    );
    const report = new ImportReport();
    const result = parseTransition(el, report);
    expect(result?.type).toBe('push');
    expect(result?.direction).toBe('left');
    expect(report.transitionsApproximated).toBe(0);
  });

  it('maps <p:push dir="l"> → from the right', () => {
    const el = parseTransitionEl(
      `<p:sld ${P_NS}><p:transition><p:push dir="l"/></p:transition></p:sld>`,
    );
    const report = new ImportReport();
    const result = parseTransition(el, report);
    expect(result?.type).toBe('push');
    expect(result?.direction).toBe('right');
  });

  it('maps <p:wipe dir="u"> → type "wipe" from below', () => {
    const el = parseTransitionEl(
      `<p:sld ${P_NS}><p:transition><p:wipe dir="u"/></p:transition></p:sld>`,
    );
    const report = new ImportReport();
    const result = parseTransition(el, report);
    expect(result?.type).toBe('wipe');
    expect(result?.direction).toBe('down');
  });

  it('maps <p:cut> → type "none"', () => {
    const el = parseTransitionEl(
      `<p:sld ${P_NS}><p:transition><p:cut/></p:transition></p:sld>`,
    );
    const report = new ImportReport();
    const result = parseTransition(el, report);
    expect(result?.type).toBe('none');
    expect(report.transitionsApproximated).toBe(0);
  });

  it('maps <p:dissolve> → type "dissolve"', () => {
    const el = parseTransitionEl(
      `<p:sld ${P_NS}><p:transition><p:dissolve/></p:transition></p:sld>`,
    );
    const report = new ImportReport();
    const result = parseTransition(el, report);
    expect(result?.type).toBe('dissolve');
  });

  it('maps <p:flip> → type "flip"', () => {
    const el = parseTransitionEl(
      `<p:sld ${P_NS}><p:transition><p:flip/></p:transition></p:sld>`,
    );
    const report = new ImportReport();
    const result = parseTransition(el, report);
    expect(result?.type).toBe('flip');
  });

  it('maps <p:cube> → type "cube"', () => {
    const el = parseTransitionEl(
      `<p:sld ${P_NS}><p:transition><p:cube/></p:transition></p:sld>`,
    );
    const report = new ImportReport();
    const result = parseTransition(el, report);
    expect(result?.type).toBe('cube');
  });

  it('keeps an effect the type has no word for beside the nearest type', () => {
    const report = new ImportReport();
    const el = parseTransitionEl(`<p:sld ${P_NS}><p:transition><p:wheel spokes="8"/></p:transition></p:sld>`);
    expect(parseTransition(el, report)).toEqual({ type: 'fade', durationMs: 500, effect: 'wheel;spokes=8' });
    expect(report.transitionsApproximated).toBe(0);
  });

  it('counts each effect it does not know, and the sound of one', () => {
    const report = new ImportReport();
    const xml = `<p:sld ${P_NS}><p:transition><p:unheardOf/><p:sndAc><p:stSnd/></p:sndAc></p:transition></p:sld>`;
    parseTransition(parseTransitionEl(xml), report);
    expect(parseTransition(parseTransitionEl(xml), report)).toEqual({ type: 'fade', durationMs: 500 });
    expect(report.transitionsApproximated).toBe(2);
    expect(report.animationMediaDropped).toBe(2);
  });

  it('treats <p:transition> with no child elements → type "none"', () => {
    const el = parseTransitionEl(
      `<p:sld ${P_NS}><p:transition spd="med"/></p:sld>`,
    );
    const report = new ImportReport();
    const result = parseTransition(el, report);
    expect(result).toEqual({ type: 'none', durationMs: 500 });
    expect(report.transitionsApproximated).toBe(0);
  });

  it('does not set direction for fade (non-directional) types', () => {
    const el = parseTransitionEl(
      `<p:sld ${P_NS}><p:transition><p:fade/></p:transition></p:sld>`,
    );
    const report = new ImportReport();
    const result = parseTransition(el, report);
    expect(result?.direction).toBeUndefined();
  });
});

describe('slideTransition', () => {
  const NS = `${P_NS} xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"
    xmlns:p14="http://schemas.microsoft.com/office/powerpoint/2010/main" xmlns:p159="x"`;
  const read = (body: string) => {
    const report = new ImportReport();
    const el = parseXml(`<p:sld ${NS}>${body}</p:sld>`).documentElement;
    return { transition: slideTransition(el, report), approximated: report.transitionsApproximated };
  };
  const alternate = (choice: string, fallback: string) =>
    `<mc:AlternateContent><mc:Choice Requires="p14">${choice}</mc:Choice><mc:Fallback>${fallback}</mc:Fallback></mc:AlternateContent>`;

  it('reads the exact duration inside mc:AlternateContent', () => {
    expect(
      read(
        alternate(
          '<p:transition spd="slow" p14:dur="2500"><p:fade/></p:transition>',
          '<p:transition spd="slow"><p:fade/></p:transition>',
        ),
      ),
    ).toEqual({ transition: { type: 'fade', durationMs: 2500 }, approximated: 0 });
  });

  it('takes the fallback of an effect it does not know, and says so', () => {
    expect(
      read(
        alternate(
          '<p:transition p14:dur="900"><p14:unheardOf/></p:transition>',
          '<p:transition><p:push dir="u"/></p:transition>',
        ),
      ),
    ).toEqual({ transition: { type: 'push', direction: 'down', durationMs: 900 }, approximated: 1 });
  });

  it('knows the cube by its 2010 name', () => {
    const { transition, approximated } = read(
      alternate('<p:transition><p14:prism/></p:transition>', '<p:transition><p:fade/></p:transition>'),
    );
    expect([transition?.type, approximated]).toEqual(['cube', 0]);
  });

  it('reads auto-advance, with or without an effect', () => {
    expect(read('<p:transition advClick="0" advTm="4000"/>').transition).toEqual({
      type: 'none', durationMs: 500, advanceAfterMs: 4000, advanceOnClick: false,
    });
    expect(read('<p:transition advTm="-1"><p:wipe/></p:transition>').transition).toEqual({
      type: 'wipe', durationMs: 500, direction: 'right',
    });
  });

  it.each([
    'p:blinds dir="vert"', 'p:cover dir="ld"', 'p:cut thruBlk="1"', 'p:split orient="vert" dir="in"', 'p:zoom dir="in"',
    'p14:flip dir="r"', 'p14:prism dir="u" isContent="1" isInverted="1"', 'p14:glitter dir="d" pattern="hexagon"',
    'p15:prstTrans prst="airplane" invX="1"', 'p159:morph option="byWord"',
  ])('reads back what it exports: %s', (tag) => {
    const { transition } = read(`<p:transition>${`<${tag}/>`.replace('p15:', 'p14:')}</p:transition>`);
    expect(transition?.effect).toBeDefined();
    const timed = { ...transition!, durationMs: 1234 };
    expect(read(transitionToXml(timed)).transition).toEqual(timed);
    expect(transitionToXml(timed)).toContain(`<${tag.split(' ')[0]} `);
  });
});
