import { embedChars } from './render';
import type { DiscordEmbed, DiscordMessage } from './types';

/**
 * The list behind `/ctf links`. This file is the one place to edit it: the
 * handler renders from it and `scripts/register-commands.ts` builds the
 * `category` choices from it, so adding a site needs no other change, and adding
 * or renaming a category only needs `npm run register` afterwards.
 *
 * `test/links.test.ts` holds every entry to Discord's limits, so an edit that
 * would make the reply too large fails a test instead of the command.
 */

export interface LinkSite {
  readonly name: string;
  readonly url: string;
  /** One short Japanese line on what the site is for. */
  readonly note: string;
}

export interface LinkCategory {
  /** Sent by Discord as the option value. Lowercase ASCII; keep it stable. */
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

const EMBED_COLOR = 0x5865f2;

export const formatSite = (site: LinkSite): string => `- [${site.name}](${site.url}) — ${site.note}`;

export const buildCategoryEmbed = (category: LinkCategory): DiscordEmbed => ({
  title: category.label,
  description: category.sites.map(formatSite).join('\n'),
  color: EMBED_COLOR,
});

export const findCategory = (id: string): LinkCategory | undefined =>
  LINK_CATEGORIES.find((category) => category.id === id);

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
    const category = categories.find((candidate) => candidate.id === categoryId);
    if (!category) {
      return { content: `不明なカテゴリです: \`${categoryId}\`\n\n${categoryNames(categories)}` };
    }
    return { embeds: [buildCategoryEmbed(category)] };
  }

  if (categories.length === 0) return { content: 'まだサイトが登録されていません。' };

  const embeds = categories.map(buildCategoryEmbed);
  if (fits(embeds)) return { embeds };

  return {
    content: `一覧が1件のメッセージに収まらないため、カテゴリを指定してください。\n\n${categoryNames(categories)}`,
  };
};
