import { countryFor } from './country-catalog.ts';

export type SequenceLanguageMode = 'english' | 'country';

export function sequenceLanguageMode(value: unknown = 'english'): SequenceLanguageMode {
  if (value === 'english' || value === 'country') return value;
  throw Object.assign(new Error('请选择有效的序列生成语言'), { status: 400 });
}

// Make a country-level choice only for supported, unambiguous markets.
const languages: Record<string, [string, string, string]> = {};
for (const [codes, name, label, greeting] of [
  ['US GB AU NZ', 'English', '英文', 'Hi {company} team,'],
  ['FR', 'French', '法语', 'Bonjour,'],
  ['DE AT', 'German', '德语', 'Guten Tag,'],
  ['ES MX CL AR CO UY CR', 'Spanish', '西班牙语', 'Hola,'],
  ['PT BR', 'Portuguese', '葡萄牙语', 'Olá,'],
  ['IT', 'Italian', '意大利语', 'Buongiorno,'],
  ['NL', 'Dutch', '荷兰语', 'Goedendag,'],
  ['JP', 'Japanese', '日语', '{company} ご担当者様'],
  ['KR', 'Korean', '韩语', '{company} 담당자님께,'],
  ['CN', 'Simplified Chinese', '简体中文', '{company}团队，您好！'],
  ['TW', 'Traditional Chinese', '繁体中文', '{company}團隊您好：'],
  ['TH', 'Thai', '泰语', 'เรียน ทีมงาน {company}'],
  ['VN', 'Vietnamese', '越南语', 'Kính gửi đội ngũ {company},'],
  ['PL', 'Polish', '波兰语', 'Dzień dobry,'],
  ['SE', 'Swedish', '瑞典语', 'Hej,'],
  ['DK', 'Danish', '丹麦语', 'Hej,'],
  ['NO', 'Norwegian', '挪威语', 'Hei,'],
  ['GR', 'Greek', '希腊语', 'Καλημέρα σας,'],
  ['TR', 'Turkish', '土耳其语', 'Merhaba,'],
  ['ID', 'Indonesian', '印尼语', 'Halo,'],
])
  for (const code of codes.split(' ')) languages[code] = [name, label, greeting];

export function sequenceLanguage(mode: unknown, market?: string) {
  const automatic = sequenceLanguageMode(mode) === 'country';
  const country = countryFor(market);
  const match = automatic && country ? languages[country.code] : undefined;
  const [name, label, greeting] = match || languages.US;
  const notice =
    automatic && !match
      ? (country?.zh || '国家资料不足') + ' · 无法确定写作语言，已使用英文'
      : automatic
        ? country?.zh + ' · ' + label
        : '英文';
  return { name, notice, greeting };
}
