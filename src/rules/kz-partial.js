import ru, { ruStyleRun } from './ru-sp1-13130-2020.js';

const REG = 'https://adilet.zan.kz/rus/docs/V2100024045';
const ref = (section) => ({
  code: 'Технический регламент РК № 405 / СП РК 2.02-101-2022 (Kazakhstan)', section, url: REG, verification: 'unverified',
});
const R = {
  count: ref('Section 5 §181+ (general); numbers assumed equal to СП 1.13130.2020 п. 4.2.7'),
  width: ref('Numbers assumed equal to СП 1.13130.2020 п. 4.2.19'),
  separation: ref('Assumed equal to СП 1.13130.2020 (½ max diagonal)'),
  loseOne: ref('Assumed equal to СП 1.13130.2020 section 4.2'),
  travel: ref('Not loaded'),
};

export default {
  ...ru,
  id: 'KZ-SP-RK',
  country: 'Kazakhstan',
  countryCode: 'KZ',
  aliases: ['KZ', 'KAZAKHSTAN', 'КАЗАХСТАН', 'ҚАЗАҚСТАН', 'СП РК', 'SP RK'],
  name: 'Kazakhstan: Technical Regulation No. 405 "General fire safety requirements" + СП РК 2.02-101-2022 (numbers provisional)',
  shortName: 'KZ (provisional)',
  status: 'provisional',
  coverageNote:
    'PROVISIONAL. The Technical Regulation (No. 405, section 5) gives only general egress rules; the numbers live in СП РК 2.02-101-2022, which has not been checked yet. Until then this uses the Russian СП 1.13130.2020 numbers that the Kazakh code historically follows. Do not rely on it without checking СП РК.',
  sources: [
    { label: 'Technical Regulation No. 405 (Adilet)', url: REG },
    { label: 'СП 1.13130.2020 section 4.2 (used as a stand-in)', url: ru.sources[0].url },
  ],
  run: ruStyleRun(R),
};
