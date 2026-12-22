import { describe, expect, it } from 'vitest';
import {
  buildCategoryEmbed,
  buildLinksMessage,
  DISCORD_LIMITS,
  LINK_CATEGORIES,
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
