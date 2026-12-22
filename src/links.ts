import { embedChars } from './render';
import { attempt, attemptAsync, err, ok, unwrapOr, type Result } from './result';
import type { DiscordEmbed, DiscordMessage } from './types';

/**
 * The list behind `/ctf links`.
 *
 * `LINK_CATEGORIES` below is the default list and the only place categories are
 * defined: the handler renders from it, and `scripts/register-commands.ts`
 * builds the `category` choices from it. Admins can add and remove sites from
 * Discord (`/ctf links add|remove`); those edits live in KV under `links` and
 * replace a category's default sites. A category KV has never touched keeps its
 * defaults, so a category added here shows up without a migration. Adding or
 * renaming a category still needs `npm run register`. See ADR-0008.
 *
 * `test/links.test.ts` holds the defaults to Discord's limits, and `addSite`
 * refuses an edit that would break them, so neither path can make the reply a 400.
 */

export interface LinkSite {
  readonly name: string;
  readonly url: string;
  /** One short Japanese line on what the site is for. May be empty for sites added from Discord. */
  readonly note: string;
}

export interface LinkCategory {
  /** Sent by Discord as the option value and used as the KV field. Lowercase ASCII; keep it stable. */
  readonly id: string;
  /** Shown to users as the embed title and the choice name. */
  readonly label: string;
  readonly sites: ReadonlyArray<LinkSite>;
}

export const LINK_CATEGORIES: ReadonlyArray<LinkCategory> = [
  {
    id: 'general',
    label: '🧰 総合',
    sites: [
      { name: 'CyberChef', url: 'https://gchq.github.io/CyberChef/', note: 'エンコード・変換・解析の万能ツール' },
      { name: 'dCode', url: 'https://www.dcode.fr/en', note: '古典暗号や記号の識別・解読' },
      { name: 'HackTricks', url: 'https://book.hacktricks.wiki/', note: '攻撃手法の逆引き辞典' },
      { name: 'CTFtime', url: 'https://ctftime.org/', note: '大会情報とwriteup' },
    ],
  },
  {
    id: 'crypto',
    label: '🔐 暗号',
    sites: [
      { name: 'FactorDB', url: 'http://factordb.com/', note: '大きな数の素因数分解データベース' },
      { name: 'quipqiup', url: 'https://quipqiup.com/', note: '換字式暗号の自動解読' },
      { name: 'CrackStation', url: 'https://crackstation.net/', note: 'ハッシュの逆引き' },
      { name: 'SageMathCell', url: 'https://sagecell.sagemath.org/', note: 'ブラウザでSageMathを実行' },
      { name: 'RsaCtfTool', url: 'https://github.com/RsaCtfTool/RsaCtfTool', note: 'RSAの典型的な弱点をまとめて試す' },
    ],
  },
  {
    id: 'web',
    label: '🌐 Web',
    sites: [
      { name: 'Webhook.site', url: 'https://webhook.site/', note: 'リクエストを受け取って中身を見る' },
      { name: 'jwt.io', url: 'https://jwt.io/', note: 'JWTのデコード・検証' },
      { name: 'PayloadsAllTheThings', url: 'https://github.com/swisskyrepo/PayloadsAllTheThings', note: '脆弱性別のペイロード集' },
      { name: 'CSP Evaluator', url: 'https://csp-evaluator.withgoogle.com/', note: 'CSPの抜け穴チェック' },
      { name: 'Reverse Shell Generator', url: 'https://www.revshells.com/', note: 'リバースシェルのワンライナー生成' },
    ],
  },
  {
    id: 'forensics',
    label: '🔍 フォレンジック・ステガノ',
    sites: [
      { name: "Aperi'Solve", url: 'https://www.aperisolve.com/', note: '画像ステガノの各種ツールを一括実行' },
      { name: 'StegOnline', url: 'https://georgeom.net/StegOnline/', note: 'ビットプレーンなど画像を細かく調べる' },
      { name: 'FotoForensics', url: 'https://fotoforensics.com/', note: 'ELAやメタデータで画像を解析' },
    ],
  },
  {
    id: 'rev',
    label: '⚙️ リバース・Pwn',
    sites: [
      { name: 'Dogbolt', url: 'https://dogbolt.org/', note: '複数のデコンパイラの出力を並べて比較' },
      { name: 'Compiler Explorer', url: 'https://godbolt.org/', note: 'ソースとアセンブリを見比べる' },
      { name: 'libc.rip', url: 'https://libc.rip/', note: 'リークしたアドレスからlibcを特定' },
      { name: 'x64.syscall.sh', url: 'https://x64.syscall.sh/', note: 'Linuxシステムコール番号表' },
      { name: 'GTFOBins', url: 'https://gtfobins.github.io/', note: 'コマンドを使った権限昇格・脱出' },
    ],
  },
  {
    id: 'osint',
    label: '🕵️ OSINT',
    sites: [
      { name: 'Wayback Machine', url: 'https://web.archive.org/', note: 'Webページの過去の版' },
      { name: 'crt.sh', url: 'https://crt.sh/', note: '証明書ログからサブドメインを探す' },
      { name: 'OSINT Framework', url: 'https://osintframework.com/', note: '調べる対象別のツール一覧' },
    ],
  },
];

/** Discord's own caps; exceeding any one makes the whole reply a 400. */
export const DISCORD_LIMITS = {
  embedsPerMessage: 10,
  embedCharsPerMessage: 6000,
  embedTitle: 256,
  embedDescription: 4096,
  choiceName: 100,
  choiceValue: 100,
  choicesPerOption: 25,
} as const;

/** Bounds on a site added from Discord. The slash command declares the same lengths. */
export const SITE_LIMITS = {
  name: 50,
  url: 300,
  note: 100,
  sitesPerCategory: 25,
} as const;

const EMBED_COLOR = 0x5865f2;

/** A bare `)` would end a masked link early, so parentheses are percent-encoded. */
const linkTarget = (url: string): string => url.replace(/\(/g, '%28').replace(/\)/g, '%29');

export const formatSite = (site: LinkSite): string =>
  `- [${site.name}](${linkTarget(site.url)})${site.note ? ` — ${site.note}` : ''}`;

export const buildCategoryEmbed = (category: LinkCategory): DiscordEmbed => ({
  title: category.label,
  description:
    category.sites.length > 0
      ? category.sites.map(formatSite).join('\n')
      : 'このカテゴリにはまだサイトがありません。',
  color: EMBED_COLOR,
});

export const findCategory = (
  id: string,
  categories: ReadonlyArray<LinkCategory> = LINK_CATEGORIES,
): LinkCategory | undefined => categories.find((category) => category.id === id);

const fits = (embeds: ReadonlyArray<DiscordEmbed>): boolean =>
  embeds.length <= DISCORD_LIMITS.embedsPerMessage &&
  embeds.reduce((total, embed) => total + embedChars(embed), 0) <=
    DISCORD_LIMITS.embedCharsPerMessage;

const categoryNames = (categories: ReadonlyArray<LinkCategory>): string =>
  categories.map((category) => `\`${category.id}\` ${category.label}`).join('\n');

/**
 * An interaction gets exactly one reply, so the list cannot span messages the
 * way the digest does. If it outgrows one message, the reply says so and asks
 * for a category rather than letting Discord reject it.
 */
export const buildLinksMessage = (
  categoryId?: string,
  categories: ReadonlyArray<LinkCategory> = LINK_CATEGORIES,
): DiscordMessage => {
  if (categoryId !== undefined) {
    const category = findCategory(categoryId, categories);
    if (!category) {
      return { content: `不明なカテゴリです: \`${categoryId}\`\n\n${categoryNames(categories)}` };
    }
    return { embeds: [buildCategoryEmbed(category)] };
  }

  const populated = categories.filter((category) => category.sites.length > 0);
  if (populated.length === 0) return { content: 'まだサイトが登録されていません。' };

  const embeds = populated.map(buildCategoryEmbed);
  if (fits(embeds)) return { embeds };

  return {
    content: `一覧が1件のメッセージに収まらないため、カテゴリを指定してください。\n\n${categoryNames(categories)}`,
  };
};

// ---------------------------------------------------------------------------
// Editing

const hasControl = (text: string): boolean => /[\u0000-\u001f\u007f]/.test(text);

/** Validates one site typed into `/ctf links add`. Returns it trimmed and normalised. */
export const validateSite = (input: {
  readonly name: string;
  readonly url: string;
  readonly note?: string;
}): Result<LinkSite, string> => {
  const name = input.name.trim();
  const rawUrl = input.url.trim();
  const note = (input.note ?? '').trim();

  if (name === '') return err('サイト名を指定してください。');
  if (name.length > SITE_LIMITS.name) return err(`サイト名は${SITE_LIMITS.name}文字以内にしてください。`);
  if (/[[\]]/.test(name) || hasControl(name)) return err('サイト名に `[` `]` や改行は使えません。');

  if (note.length > SITE_LIMITS.note) return err(`説明は${SITE_LIMITS.note}文字以内にしてください。`);
  if (hasControl(note)) return err('説明に改行は使えません。');

  if (rawUrl.length > SITE_LIMITS.url) return err(`URLは${SITE_LIMITS.url}文字以内にしてください。`);
  if (/\s/.test(rawUrl)) return err('URLに空白は使えません。');

  const url = attempt(
    () => new URL(rawUrl),
    () => 'URLの形式が正しくありません（`https://` から書いてください）。',
  );
  if (!url.ok) return url;
  const parsed = url.value;
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return err('URLは `http://` か `https://` で始めてください。');
  }
  if (parsed.username || parsed.password) return err('ユーザー名やパスワードを含むURLは登録できません。');

  return ok({ name, url: parsed.href, note });
};

const sameName = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();

const replaceSites = (
  categories: ReadonlyArray<LinkCategory>,
  id: string,
  sites: ReadonlyArray<LinkSite>,
): ReadonlyArray<LinkCategory> =>
  categories.map((category) => (category.id === id ? { ...category, sites } : category));

/** Adds a site to an existing category, refusing anything Discord would reject later. */
export const addSite = (
  categories: ReadonlyArray<LinkCategory>,
  categoryId: string,
  input: { readonly name: string; readonly url: string; readonly note?: string },
): Result<ReadonlyArray<LinkCategory>, string> => {
  const category = findCategory(categoryId, categories);
  if (!category) return err(`不明なカテゴリです: \`${categoryId}\``);

  const site = validateSite(input);
  if (!site.ok) return site;

  if (category.sites.some((existing) => sameName(existing.name, site.value.name))) {
    return err(`「${site.value.name}」はすでに ${category.label} にあります。`);
  }
  const duplicate = categories
    .flatMap((other) => other.sites.map((existing) => ({ other, existing })))
    .find(({ existing }) => existing.url === site.value.url);
  if (duplicate) {
    return err(`そのURLは ${duplicate.other.label} に「${duplicate.existing.name}」として登録済みです。`);
  }
  if (category.sites.length >= SITE_LIMITS.sitesPerCategory) {
    return err(`1つのカテゴリに登録できるのは${SITE_LIMITS.sitesPerCategory}件までです。`);
  }

  const sites = [...category.sites, site.value];
  const description = buildCategoryEmbed({ ...category, sites }).description ?? '';
  if (description.length > DISCORD_LIMITS.embedDescription) {
    return err('このカテゴリはDiscordの文字数上限に近いため、これ以上追加できません。');
  }

  return ok(replaceSites(categories, categoryId, sites));
};

/** Removes a site by name (case-insensitive) from one category. */
export const removeSite = (
  categories: ReadonlyArray<LinkCategory>,
  categoryId: string,
  name: string,
): Result<{ readonly categories: ReadonlyArray<LinkCategory>; readonly removed: LinkSite }, string> => {
  const category = findCategory(categoryId, categories);
  if (!category) return err(`不明なカテゴリです: \`${categoryId}\``);

  const removed = category.sites.find((site) => sameName(site.name, name));
  if (!removed) {
    const names = category.sites.map((site) => `\`${site.name}\``).join(', ') || 'なし';
    return err(`${category.label} に「${name.trim()}」はありません。登録済み: ${names}`);
  }

  return ok({
    categories: replaceSites(
      categories,
      categoryId,
      category.sites.filter((site) => site !== removed),
    ),
    removed,
  });
};

// ---------------------------------------------------------------------------
// Storage

const KV_KEY = 'links';

/** Stored shape: category id → its full site list. Labels and order always come from the code. */
type StoredLinks = Readonly<Record<string, ReadonlyArray<LinkSite>>>;

const isStoredSite = (value: unknown): value is LinkSite => {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  if (typeof record.name !== 'string' || typeof record.url !== 'string') return false;
  if (record.note !== undefined && typeof record.note !== 'string') return false;
  return validateSite({ name: record.name, url: record.url, note: record.note as string | undefined }).ok;
};

/**
 * KV holds whatever was last written there, including by hand via `cf kv`.
 * Unknown categories are ignored, an invalid site is dropped rather than sinking
 * its whole category, and a category with no stored entry keeps its defaults.
 */
export const sanitizeLinks = (
  stored: unknown,
  defaults: ReadonlyArray<LinkCategory> = LINK_CATEGORIES,
): ReadonlyArray<LinkCategory> => {
  if (typeof stored !== 'object' || stored === null || Array.isArray(stored)) return defaults;
  const record = stored as Record<string, unknown>;
  let dropped = 0;

  const categories = defaults.map((category) => {
    const sites: unknown = record[category.id];
    if (!Array.isArray(sites)) return category;

    const valid = sites.filter(isStoredSite).map((site) => ({ ...site, note: site.note ?? '' }));
    dropped += sites.length - valid.length;
    return { ...category, sites: valid.slice(0, SITE_LIMITS.sitesPerCategory) };
  });

  if (dropped > 0) console.warn(`links: ignoring ${dropped} invalid stored site(s)`);
  return categories;
};

/** Total: KV absence or corruption yields the defaults rather than a failure. */
export const loadLinks = async (kv: KVNamespace | undefined): Promise<ReadonlyArray<LinkCategory>> => {
  if (!kv) return LINK_CATEGORIES;

  const stored = await attemptAsync(
    () => kv.get<unknown>(KV_KEY, 'json'),
    () => 'kv read failed',
  );

  return sanitizeLinks(unwrapOr(stored, null));
};

const STORAGE_UNAVAILABLE = 'サイト一覧を保存できません（KVストレージを利用できませんでした）。';

export const saveLinks = (
  kv: KVNamespace | undefined,
  categories: ReadonlyArray<LinkCategory>,
): Promise<Result<void, string>> => {
  if (!kv) return Promise.resolve(err(STORAGE_UNAVAILABLE));

  const stored: StoredLinks = Object.fromEntries(
    categories.map((category) => [category.id, category.sites]),
  );
  return attemptAsync(
    () => kv.put(KV_KEY, JSON.stringify(stored)),
    () => STORAGE_UNAVAILABLE,
  );
};

/** Drops every edit made from Discord, so the defaults in this file apply again. */
export const resetLinks = (kv: KVNamespace | undefined): Promise<Result<void, string>> =>
  kv
    ? attemptAsync(
        () => kv.delete(KV_KEY),
        () => STORAGE_UNAVAILABLE,
      )
    : Promise.resolve(err(STORAGE_UNAVAILABLE));
