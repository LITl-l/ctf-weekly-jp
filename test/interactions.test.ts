import { describe, expect, it, vi } from 'vitest';
import fixture from './fixtures/ctftime.json';
import { canManageLinks, handleInteraction, type Interaction } from '../src/discord/interactions';
import { findCategory, LINK_CATEGORIES } from '../src/links';
import type { Env } from '../src/types';

const env = {
  CONFIG: undefined,
  AI_BASE_URL: 'https://ai.example.com/v1',
  AI_MODEL: 'test-model',
  AI_API_KEY: 'test-key',
  CTFTIME_USER_AGENT: 'ctf-weekly-jp/test',
  DISCORD_WEBHOOK_URL: 'https://discord.example.com/webhook',
  DISCORD_PUBLIC_KEY: '',
  DISCORD_APP_ID: 'app-id',
} as unknown as Env;

const command = (name: string, options: ReadonlyArray<unknown> = []): Interaction =>
  ({
    type: 2,
    token: 'interaction-token',
    application_id: 'app-id',
    data: { name: 'ctf', options: [{ name, type: 1, options }] },
  }) as unknown as Interaction;

/** `/ctf config <sub>` nests one level deeper than `/ctf next`. */
const configCommand = (sub: string, options: ReadonlyArray<unknown> = []): Interaction =>
  command('config', [{ name: sub, type: 1, options }]);

const ADMINISTRATOR = 1n << 3n;
const MANAGE_GUILD = 1n << 5n;

/** `/ctf links <sub>` is a group, like config; `permissions` is the member's bitfield. */
const linksCommand = (
  sub: string,
  options: ReadonlyArray<unknown> = [],
  permissions?: string,
): Interaction =>
  ({
    ...command('links', [{ name: sub, type: 1, options }]),
    ...(permissions === undefined ? {} : { member: { permissions } }),
  }) as Interaction;

const addOptions = [
  { name: 'category', type: 3, value: 'web' },
  { name: 'name', type: 3, value: 'Example' },
  { name: 'url', type: 3, value: 'https://example.com/tool' },
  { name: 'note', type: 3, value: 'テスト用' },
];

/** Just enough KV for links: JSON get, put and delete over a Map. */
const memoryKv = () => {
  const store = new Map<string, unknown>();
  const kv = {
    store,
    get: async (key: string) => store.get(key) ?? null,
    put: async (key: string, value: string) => void store.set(key, JSON.parse(value)),
    delete: async (key: string) => void store.delete(key),
  };
  return kv;
};

const withKv = (kv: ReturnType<typeof memoryKv>): Env =>
  ({ ...env, CONFIG: kv as unknown as KVNamespace }) as Env;

/** Captures what `waitUntil` was handed so a test can await the deferred work. */
const collector = () => {
  const promises: Promise<unknown>[] = [];
  return { waitUntil: (promise: Promise<unknown>) => void promises.push(promise), promises };
};

interface Sent {
  readonly url: string;
  readonly method: string;
  readonly body: string;
}

/** Routes CTFtime to the fixture, fails the AI, and records Discord traffic. */
const recordingFetch = (discord: (sent: Sent) => Response | Promise<Response>) => {
  const sent: Sent[] = [];
  const impl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const href = String(url);
    if (href.includes('ctftime.org')) return Response.json(fixture);
    if (!href.includes('discord.com')) return new Response('ai down', { status: 503 });

    const record = { url: href, method: init?.method ?? 'GET', body: String(init?.body ?? '') };
    sent.push(record);
    return discord(record);
  });
  return { fetchImpl: impl as unknown as typeof fetch, sent };
};

describe('handleInteraction', () => {
  it('answers Discord’s PING probe with a PONG', async () => {
    const response = await handleInteraction(
      { type: 1, token: 't', application_id: 'app-id' } as Interaction,
      env,
      collector(),
    );
    await expect(response.json()).resolves.toEqual({ type: 1 });
  });

  it('acknowledges /ctf next before the digest is anywhere near done', async () => {
    const stalled = vi.fn(() => new Promise<Response>(() => {})) as unknown as typeof fetch;
    const ctx = collector();

    const response = await handleInteraction(command('next'), env, ctx, stalled);

    await expect(response.json()).resolves.toEqual({ type: 5 });
    expect(ctx.promises).toHaveLength(1);
    expect(stalled).toHaveBeenCalled();
  });

  it('edits the deferred placeholder with the digest', async () => {
    const { fetchImpl, sent } = recordingFetch(() => new Response(null, { status: 204 }));
    const ctx = collector();

    await handleInteraction(command('next'), env, ctx, fetchImpl);
    await ctx.promises[0];

    expect(sent[0]!.method).toBe('PATCH');
    expect(sent[0]!.url).toContain('/messages/@original');
    expect(sent[0]!.body).toContain('今週のCTF');
  });

  it('logs when Discord refuses the edit instead of failing silently', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { fetchImpl } = recordingFetch(() => new Response('bad request', { status: 400 }));
    const ctx = collector();

    await handleInteraction(command('next'), env, ctx, fetchImpl);
    await expect(ctx.promises[0]).resolves.toBeUndefined();

    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });

  it('settles rather than rejecting when the follow-up call throws', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { fetchImpl } = recordingFetch(() => {
      throw new Error('socket closed');
    });
    const ctx = collector();

    await handleInteraction(command('next'), env, ctx, fetchImpl);
    await expect(ctx.promises[0]).resolves.toBeUndefined();

    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });

  it('tells the user when the run itself fails, rather than spinning forever', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { fetchImpl, sent } = recordingFetch(() => new Response(null, { status: 204 }));
    const broken = {
      ...env,
      get CONFIG(): never {
        throw new Error('binding missing');
      },
    } as unknown as Env;
    const ctx = collector();

    await handleInteraction(command('next'), broken, ctx, fetchImpl);
    await expect(ctx.promises[0]).resolves.toBeUndefined();

    expect(sent[0]!.method).toBe('PATCH');
    expect(sent[0]!.body).toContain('失敗');
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });

  it('shows the config without a KV binding', async () => {
    const response = await handleInteraction(configCommand('show'), env, collector());
    const body = (await response.json()) as { data: { content: string } };
    expect(body.data.content).toContain('現在の設定');
  });

  it('says storage is unavailable instead of throwing on reset', async () => {
    const response = await handleInteraction(configCommand('reset'), env, collector());
    const body = (await response.json()) as { data: { content: string } };
    expect(body.data.content).toContain('設定を保存できません');
  });

  it('says storage is unavailable instead of throwing on set', async () => {
    const response = await handleInteraction(
      configCommand('set', [
        { name: 'key', type: 3, value: 'days' },
        { name: 'value', type: 3, value: '14' },
      ]),
      env,
      collector(),
    );
    const body = (await response.json()) as { data: { content: string } };
    expect(body.data.content).toContain('設定を保存できません');
  });

  it('shows every link category to the caller only by default', async () => {
    const response = await handleInteraction(linksCommand('show'), env, collector());
    const body = (await response.json()) as {
      type: number;
      data: { flags?: number; embeds: ReadonlyArray<{ title: string }> };
    };
    expect(body.type).toBe(4);
    expect(body.data.flags).toBe(64);
    expect(body.data.embeds.map((embed) => embed.title)).toEqual(
      LINK_CATEGORIES.map((category) => category.label),
    );
  });

  it('narrows the links to one category', async () => {
    const response = await handleInteraction(
      linksCommand('show', [{ name: 'category', type: 3, value: 'crypto' }]),
      env,
      collector(),
    );
    const body = (await response.json()) as { data: { embeds: ReadonlyArray<{ title: string }> } };
    expect(body.data.embeds).toHaveLength(1);
    expect(body.data.embeds[0]!.title).toBe(findCategory('crypto')!.label);
  });

  it('posts the links for the whole channel when asked to share', async () => {
    const response = await handleInteraction(
      linksCommand('show', [{ name: 'share', type: 5, value: true }]),
      env,
      collector(),
    );
    const body = (await response.json()) as { data: { flags?: number; embeds: unknown[] } };
    expect(body.data.flags).toBeUndefined();
    expect(body.data.embeds.length).toBeGreaterThan(0);
  });

  it('refuses to edit the links for a member without Manage Server', async () => {
    const kv = memoryKv();
    for (const sub of ['add', 'remove', 'reset']) {
      const response = await handleInteraction(
        linksCommand(sub, addOptions, '2048'),
        withKv(kv),
        collector(),
      );
      const body = (await response.json()) as { data: { content: string; flags: number } };
      expect(body.data.content).toContain('サーバー管理');
      expect(body.data.flags).toBe(64);
    }
    expect(kv.store.size).toBe(0);
  });

  it('lets a Manage Server member add a site, and shows it afterwards', async () => {
    const kv = memoryKv();
    const added = await handleInteraction(
      linksCommand('add', addOptions, String(MANAGE_GUILD)),
      withKv(kv),
      collector(),
    );
    const addBody = (await added.json()) as { data: { content: string; flags: number } };
    expect(addBody.data.content).toContain('追加しました');
    expect(addBody.data.flags).toBe(64);

    const shown = await handleInteraction(
      linksCommand('show', [{ name: 'category', type: 3, value: 'web' }]),
      withKv(kv),
      collector(),
    );
    const showBody = (await shown.json()) as { data: { embeds: ReadonlyArray<{ description: string }> } };
    expect(showBody.data.embeds[0]!.description).toContain('[Example](https://example.com/tool)');
  });

  it('lets an administrator remove a site', async () => {
    const kv = memoryKv();
    const response = await handleInteraction(
      linksCommand(
        'remove',
        [
          { name: 'category', type: 3, value: 'crypto' },
          { name: 'name', type: 3, value: 'factordb' },
        ],
        String(ADMINISTRATOR),
      ),
      withKv(kv),
      collector(),
    );
    const body = (await response.json()) as { data: { content: string } };
    expect(body.data.content).toContain('「FactorDB」');
    expect(JSON.stringify(kv.store.get('links'))).not.toContain('factordb.com');
  });

  it('explains a rejected site instead of saving it', async () => {
    const kv = memoryKv();
    const response = await handleInteraction(
      linksCommand(
        'add',
        [
          { name: 'category', type: 3, value: 'web' },
          { name: 'name', type: 3, value: 'Bad' },
          { name: 'url', type: 3, value: 'javascript:alert(1)' },
        ],
        String(MANAGE_GUILD),
      ),
      withKv(kv),
      collector(),
    );
    const body = (await response.json()) as { data: { content: string } };
    expect(body.data.content).toContain('❌');
    expect(kv.store.size).toBe(0);
  });

  it('resets the links back to the defaults', async () => {
    const kv = memoryKv();
    kv.store.set('links', { crypto: [] });
    const response = await handleInteraction(
      linksCommand('reset', [], String(MANAGE_GUILD)),
      withKv(kv),
      collector(),
    );
    const body = (await response.json()) as { data: { content: string } };
    expect(body.data.content).toContain('初期状態');
    expect(kv.store.has('links')).toBe(false);
  });

  it('says storage is unavailable instead of throwing when adding without KV', async () => {
    const response = await handleInteraction(
      linksCommand('add', addOptions, String(MANAGE_GUILD)),
      env,
      collector(),
    );
    const body = (await response.json()) as { data: { content: string } };
    expect(body.data.content).toContain('保存できません');
  });
});

describe('canManageLinks', () => {
  const as = (permissions?: string): Interaction =>
    ({ ...linksCommand('add'), member: permissions === undefined ? undefined : { permissions } }) as Interaction;

  it('accepts Manage Server or Administrator, alone or among other bits', () => {
    expect(canManageLinks(as(String(MANAGE_GUILD)))).toBe(true);
    expect(canManageLinks(as(String(ADMINISTRATOR)))).toBe(true);
    expect(canManageLinks(as(String(MANAGE_GUILD | (1n << 40n))))).toBe(true);
  });

  it('refuses everyone else, including DMs and malformed bitfields', () => {
    expect(canManageLinks(as('0'))).toBe(false);
    expect(canManageLinks(as(String(1n << 11n)))).toBe(false);
    expect(canManageLinks(as(undefined))).toBe(false);
    expect(canManageLinks(as('not-a-number'))).toBe(false);
  });
});
