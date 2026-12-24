import type { Person } from '@insight/client-sdk';

const FRONT = 'M10 13c-.4-6.5 2.5-8.8 6-8.8s6.6 2.3 6.2 8.8c-1-3-2.4-4.3-4-4.6-3 .6-6.5.7-8.2 4.6z';
const BACK = {
  curly: 'M16 1.5a9.5 9.5 0 100 19a9.5 9.5 0 100-19z',
  short: 'M10 10h12v3h-12z',
  long: 'M8.5 25c-1.5-17 2-21.5 7.5-21.5s9 4.5 7.5 21.5z',
  bob: 'M9 18c-1-11 2-14.5 7-14.5s8 3.5 7 14.5z',
};

/** Draws a small portrait. Real clients would send a profile photo here. */
function portrait(bg: string, skin: string, hair: string, top: string, back: keyof typeof BACK) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" fill="${bg}"/><path d="${BACK[back]}" fill="${hair}"/>`
    + `<path d="M3 34c0-8 5-11 13-11s13 3 13 11z" fill="${top}"/><path d="M13 17h6v7a3 3 0 01-6 0z" fill="${skin}"/>`
    + `<ellipse cx="16" cy="13.5" rx="5.6" ry="6.6" fill="${skin}"/><path d="${FRONT}" fill="${hair}"/></svg>`;
  return `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;
}
const person = (id: string, name: string, ...look: Parameters<typeof portrait>): Person => ({ id, name, avatar: portrait(...look) });

export const mina = person('mina', 'Mina Okafor', '#4B3A66', '#8A5A3C', '#1E1512', '#E4B94F', 'curly');
export const tomas = person('tomas', 'Tomás Rey', '#24476E', '#D9A27A', '#2B1D16', '#DDE3EA', 'short');
export const priya = person('priya', 'Priya Nair', '#6A3040', '#B97C55', '#17110F', '#5FA8A0', 'long');
export const jonas = person('jonas', 'Jonas Lind', '#5B4526', '#EBC3A0', '#C99A4E', '#3E5C86', 'short');
export const aiko = person('aiko', 'Aiko Mori', '#1F5540', '#E8BE9A', '#1A1618', '#D9735E', 'bob');
export const sam = person('sam', 'Sam Rivera', '#3A3A41', '#C99570', '#4A3222', '#8E9BB0', 'short');

export const others: Person[] = [
  person('lena', 'Lena Fischer', '#3B4A2A', '#F0CDB0', '#8C4A2B', '#C9D4B5', 'long'),
  person('omar', 'Omar Haddad', '#54343A', '#C08A62', '#1B1412', '#E0A458', 'short'),
  person('ines', 'Inês Duarte', '#28505A', '#D8A681', '#3A2219', '#F0E2C8', 'curly'),
  person('wei', 'Wei Zhang', '#433A5C', '#E9C29C', '#15120F', '#7FB0C8', 'short'),
  person('ada', 'Ada Bello', '#5E3B22', '#6E4630', '#120D0B', '#8FC3A0', 'bob'),
  person('noah', 'Noah Berg', '#2C3F66', '#F2CDAE', '#6B4424', '#D07A6A', 'short'),
];
export const everyone = [mina, tomas, priya, jonas, aiko, ...others];
