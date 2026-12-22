import { describe, expect, it, vi } from 'vitest';
import {
  addSite,
  buildCategoryEmbed,
  buildLinksMessage,
  DISCORD_LIMITS,
  findCategory,
  formatSite,
  LINK_CATEGORIES,
  loadLinks,
  removeSite,
  sanitizeLinks,
  saveLinks,
  SITE_LIMITS,
  validateSite,
  type LinkCategory,
} from '../src/links';
import { embedChars } from '../src/render';

const many = (count: number): ReadonlyArray<LinkCategory> =>
  Array.from({ length: count }, (_, index) => ({
    id: `c${index}`,
    label: `カテゴリ${index}`,
    sites: [{ name: 'Example', url: 'https://example.com/', note: '例' }],
  }));

describe('LINK_CATEGORIES', () => {
  it('has unique, Discord-safe category ids', () => {
    const ids = LINK_CATEGORIES.map((category) => category.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) {
      expect(id).toMatch(/^[a-z0-9_-]+$/);
      expect(id.length).toBeLessThanOrEqual(DISCORD_LIMITS.choiceValue);
    }
  });

  it('fits the choice list Discord accepts for the category option', () => {
    expect(LINK_CATEGORIES.length).toBeGreaterThan(0);
    expect(LINK_CATEGORIES.length).toBeLessThanOrEqual(DISCORD_LIMITS.choicesPerOption);
    for (const category of LINK_CATEGORIES) {
      expect(category.label.length).toBeGreaterThan(0);
      expect(category.label.length).toBeLessThanOrEqual(DISCORD_LIMITS.choiceName);
    }
  });

  it('lists only absolute http(s) URLs with no duplicates', () => {
    const urls = LINK_CATEGORIES.flatMap((category) => category.sites.map((site) => site.url));
    expect(new Set(urls).size).toBe(urls.length);
    for (const url of urls) {
      expect(['http:', 'https:']).toContain(new URL(url).protocol);
    }
  });

  it('gives every site a name and a note, and no category is empty', () => {
    for (const category of LINK_CATEGORIES) {
      expect(category.sites.length).toBeGreaterThan(0);
      for (const site of category.sites) {
        expect(site.name.trim()).not.toBe('');
        expect(site.note.trim()).not.toBe('');
        // A bracket in a name would break the masked link.
        expect(site.name).not.toMatch(/[[\]]/);
      }
    }
  });

  it('keeps each category within one embed', () => {
    for (const category of LINK_CATEGORIES) {
      const embed = buildCategoryEmbed(category);
      expect(embed.title!.length).toBeLessThanOrEqual(DISCORD_LIMITS.embedTitle);
      expect(embed.description!.length).toBeLessThanOrEqual(DISCORD_LIMITS.embedDescription);
    }
  });
});

describe('buildLinksMessage', () => {
  it('shows every category in one message, within Discord’s totals', () => {
    const message = buildLinksMessage();
    expect(message.embeds).toHaveLength(LINK_CATEGORIES.length);
    const total = message.embeds!.reduce((sum, embed) => sum + embedChars(embed), 0);
    expect(total).toBeLessThanOrEqual(DISCORD_LIMITS.embedCharsPerMessage);
  });

  it('renders each site as a masked link with its note', () => {
    const [embed] = buildLinksMessage('crypto').embeds!;
    expect(embed!.description).toContain('- [FactorDB](http://factordb.com/) — ');
  });

  it('names the valid categories when given an unknown one', () => {
    const message = buildLinksMessage('nope');
    expect(message.embeds).toBeUndefined();
    expect(message.content).toContain('nope');
    for (const category of LINK_CATEGORIES) expect(message.content).toContain(category.id);
  });

  it('asks for a category instead of sending more than 10 embeds', () => {
    const message = buildLinksMessage(undefined, many(11));
    expect(message.embeds).toBeUndefined();
    expect(message.content).toContain('カテゴリを指定');
  });

  it('asks for a category instead of exceeding 6000 characters', () => {
    const huge: ReadonlyArray<LinkCategory> = many(3).map((category) => ({
      ...category,
      sites: Array.from({ length: 40 }, (_, index) => ({
        name: `Site${index}`,
        url: `https://example.com/${index}`,
        note: 'とても長い説明'.repeat(5),
      })),
    }));
    expect(buildLinksMessage(undefined, huge).content).toContain('カテゴリを指定');
  });

  it('still posts something when the list is empty', () => {
    expect(buildLinksMessage(undefined, []).content).toBeTruthy();
  });
});

describe('buildLinksMessage with edited lists', () => {
  it('skips an emptied category in the full list but explains it when asked directly', () => {
    const edited = LINK_CATEGORIES.map((category) =>
      category.id === 'osint' ? { ...category, sites: [] } : category,
    );
    const all = buildLinksMessage(undefined, edited);
    expect(all.embeds!.map((embed) => embed.title)).not.toContain(findCategory('osint')!.label);
    expect(buildLinksMessage('osint', edited).embeds![0]!.description).toContain('まだサイトがありません');
  });

  it('keeps a URL with parentheses inside its masked link', () => {
    const line = formatSite({ name: 'Wiki', url: 'https://en.wikipedia.org/wiki/Foo_(bar)', note: '' });
    expect(line).toBe('- [Wiki](https://en.wikipedia.org/wiki/Foo_%28bar%29)');
  });
});

describe('validateSite', () => {
  it('trims and normalises a good site', () => {
    const result = validateSite({ name: '  Tool ', url: ' https://Example.com ', note: ' 便利 ' });
    expect(result).toEqual({ ok: true, value: { name: 'Tool', url: 'https://example.com/', note: '便利' } });
  });

  it('allows an empty note', () => {
    expect(validateSite({ name: 'Tool', url: 'https://example.com/' }).ok).toBe(true);
  });

  it.each([
    ['blank name', { name: '  ', url: 'https://example.com/' }],
    ['bracket in name', { name: 'a]b', url: 'https://example.com/' }],
    ['newline in note', { name: 'a', url: 'https://example.com/', note: 'x\ny' }],
    ['not a URL', { name: 'a', url: 'example.com' }],
    ['javascript URL', { name: 'a', url: 'javascript:alert(1)' }],
    ['credentials in URL', { name: 'a', url: 'https://user:pass@example.com/' }],
    ['space in URL', { name: 'a', url: 'https://example.com/a b' }],
    ['name too long', { name: 'x'.repeat(SITE_LIMITS.name + 1), url: 'https://example.com/' }],
    ['note too long', { name: 'a', url: 'https://example.com/', note: 'x'.repeat(SITE_LIMITS.note + 1) }],
  ])('rejects %s', (_, input) => {
    expect(validateSite(input).ok).toBe(false);
  });
});

describe('addSite', () => {
  it('appends to the chosen category only', () => {
    const result = addSite(LINK_CATEGORIES, 'web', { name: 'New', url: 'https://example.com/' });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const web = findCategory('web', result.value)!;
    expect(web.sites.at(-1)).toEqual({ name: 'New', url: 'https://example.com/', note: '' });
    expect(findCategory('crypto', result.value)).toEqual(findCategory('crypto'));
  });

  it('rejects an unknown category, a duplicate name, and a URL already listed anywhere', () => {
    expect(addSite(LINK_CATEGORIES, 'nope', { name: 'x', url: 'https://example.com/' }).ok).toBe(false);
    expect(addSite(LINK_CATEGORIES, 'crypto', { name: 'factordb', url: 'https://example.com/' }).ok).toBe(false);
    const dup = addSite(LINK_CATEGORIES, 'web', { name: 'Chef', url: 'https://gchq.github.io/CyberChef/' });
    expect(dup.ok).toBe(false);
    if (!dup.ok) expect(dup.error).toContain('CyberChef');
  });

  it('stops at the per-category cap', () => {
    const full: ReadonlyArray<LinkCategory> = [
      {
        id: 'web',
        label: 'Web',
        sites: Array.from({ length: SITE_LIMITS.sitesPerCategory }, (_, index) => ({
          name: `s${index}`,
          url: `https://example.com/${index}`,
          note: '',
        })),
      },
    ];
    expect(addSite(full, 'web', { name: 'one more', url: 'https://example.org/' }).ok).toBe(false);
  });
});

describe('removeSite', () => {
  it('removes by name regardless of case and reports what went', () => {
    const result = removeSite(LINK_CATEGORIES, 'crypto', ' FACTORDB ');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.removed.name).toBe('FactorDB');
    expect(findCategory('crypto', result.value.categories)!.sites.map((site) => site.name)).not.toContain(
      'FactorDB',
    );
  });

  it('lists what is there when the name does not match', () => {
    const result = removeSite(LINK_CATEGORIES, 'crypto', 'nope');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain('quipqiup');
  });
});

describe('sanitizeLinks', () => {
  it('falls back to the defaults for anything that is not an object', () => {
    for (const stored of [null, 'x', 42, []]) expect(sanitizeLinks(stored)).toBe(LINK_CATEGORIES);
  });

  it('replaces only the stored categories and keeps the code’s labels and order', () => {
    const result = sanitizeLinks({ crypto: [{ name: 'Only', url: 'https://example.com/' }] });
    expect(result.map((category) => category.id)).toEqual(LINK_CATEGORIES.map((category) => category.id));
    expect(findCategory('crypto', result)!.sites).toEqual([
      { name: 'Only', url: 'https://example.com/', note: '' },
    ]);
    expect(findCategory('web', result)).toEqual(findCategory('web'));
  });

  it('drops an invalid site without losing the rest, and ignores unknown categories', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const result = sanitizeLinks({
      crypto: [{ name: 'Good', url: 'https://example.com/' }, { name: 'Bad', url: 'javascript:x' }, 7],
      mystery: [{ name: 'X', url: 'https://example.org/' }],
    });
    expect(findCategory('crypto', result)!.sites.map((site) => site.name)).toEqual(['Good']);
    expect(result.find((category) => category.id === 'mystery')).toBeUndefined();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});

describe('loadLinks / saveLinks', () => {
  it('uses the defaults with no KV binding, and refuses to save without one', async () => {
    await expect(loadLinks(undefined)).resolves.toBe(LINK_CATEGORIES);
    const saved = await saveLinks(undefined, LINK_CATEGORIES);
    expect(saved.ok).toBe(false);
  });

  it('round-trips an edited list through KV', async () => {
    const store = new Map<string, string>();
    const kv = {
      get: async (key: string) => (store.has(key) ? JSON.parse(store.get(key)!) : null),
      put: async (key: string, value: string) => void store.set(key, value),
    } as unknown as KVNamespace;

    const edited = addSite(LINK_CATEGORIES, 'osint', { name: 'New', url: 'https://example.com/', note: 'n' });
    expect(edited.ok).toBe(true);
    if (!edited.ok) return;

    expect((await saveLinks(kv, edited.value)).ok).toBe(true);
    await expect(loadLinks(kv)).resolves.toEqual(edited.value);
  });

  it('falls back to the defaults when the KV read throws', async () => {
    const kv = { get: async () => { throw new Error('down'); } } as unknown as KVNamespace;
    await expect(loadLinks(kv)).resolves.toBe(LINK_CATEGORIES);
  });
});
