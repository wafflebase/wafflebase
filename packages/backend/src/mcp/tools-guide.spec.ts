import { GUIDE_TOPICS, GUIDES } from './guides';
import { annotationsFor, runTool, TOOLS, type ToolDef } from './tools';
import type { V1Client } from './v1-client';

function guideTool(): ToolDef {
  const found = TOOLS.find((t) => t.name === 'guide');
  if (!found) throw new Error('no guide tool');
  return found;
}

/** A client that fails the test if the guide tool touches the API. */
const noV1 = new Proxy(
  {},
  {
    get() {
      throw new Error('guide must not call /api/v1');
    },
  },
) as V1Client;

function text(result: {
  content: Array<{ type: string; text?: string }>;
}): string {
  return result.content.map((c) => c.text ?? '').join('\n');
}

const words = (s: string) => s.split(/\s+/).filter(Boolean).length;

/** Runs the tool the way the MCP SDK does: arguments parsed by the schema first. */
function callGuide(args: Record<string, unknown>) {
  const def = guideTool();
  return runTool(def, def.inputSchema.parse(args), { v1: noV1 });
}

describe('guide tool', () => {
  it('is a read-only tool with a topic enum', () => {
    const def = guideTool();
    expect(def.class).toBe('read');
    expect(annotationsFor(def)).toMatchObject({
      readOnlyHint: true,
      destructiveHint: false,
    });
    expect(GUIDE_TOPICS).toEqual([
      'overview',
      'docs',
      'slides',
      'boards',
      'sheets',
      'diagrams',
      'editorial',
      'markdown',
      'fields',
    ]);
  });

  it('answers the overview, listing every topic, when no topic is given', async () => {
    const result = await callGuide({});
    expect(result.isError).toBeUndefined();
    const out = text(result);
    expect(out).toBe(GUIDES.overview);
    for (const topic of GUIDE_TOPICS.filter((t) => t !== 'overview')) {
      expect(out).toContain(`\`${topic}\``);
    }
  });

  it.each(GUIDE_TOPICS)(
    'serves topic %s without calling the API',
    async (topic) => {
      const result = await callGuide({ topic });
      expect(result.isError).toBeUndefined();
      expect(text(result)).toBe(GUIDES[topic]);
      expect(result.structuredContent).toEqual({ topic });
    },
  );

  it('keeps every topic concise (about 600 words at most)', () => {
    for (const topic of GUIDE_TOPICS) {
      expect(words(GUIDES[topic])).toBeLessThanOrEqual(650);
      expect(words(GUIDES[topic])).toBeGreaterThan(60);
    }
  });

  it('rejects an unknown topic', () => {
    expect(guideTool().inputSchema.safeParse({ topic: 'poetry' }).success).toBe(
      false,
    );
  });

  it('documents the extended Markdown syntax exactly', () => {
    const md = GUIDES.markdown;
    for (const token of [
      '![',
      '"640x360"',
      '> [!NOTE]',
      '> [!TIP]',
      '> [!IMPORTANT]',
      '> [!WARNING]',
      '> [!CAUTION]',
      '{.title}',
      '{.subtitle}',
      '{align=center}',
      '{color=#',
      '{bg=#',
    ]) {
      expect(md).toContain(token);
    }
  });

  it('names only tools that exist in the catalog', () => {
    const names = new Set(TOOLS.map((t) => t.name));
    const pattern =
      /`((?:docs|slides|sheets|board|notes|comment|render|upload|create|list|read|search|snapshot|restore|copy)_[a-z_]+)`/g;
    const missing = new Set<string>();
    for (const topic of GUIDE_TOPICS) {
      for (const m of GUIDES[topic].matchAll(pattern)) {
        if (!names.has(m[1])) missing.add(`${topic}: ${m[1]}`);
      }
    }
    expect([...missing]).toEqual([]);
  });
});
