import { splitOrigins } from './configuration';

describe('splitOrigins / CORS_ORIGINS parsing', () => {
  it('defaults to local Vite ports when unset or blank', () => {
    expect(splitOrigins(undefined)).toEqual([
      'http://localhost:5173',
      'http://localhost:5174',
    ]);
    expect(splitOrigins('')).toEqual([
      'http://localhost:5173',
      'http://localhost:5174',
    ]);
    expect(splitOrigins('   ')).toEqual([
      'http://localhost:5173',
      'http://localhost:5174',
    ]);
  });

  it('parses a comma-separated Production list and trims whitespace', () => {
    expect(
      splitOrigins(
        ' https://home-made-platform.vercel.app , https://home-made-platform-q4coc4qmj-mitralearnpvtltd-prog.vercel.app ',
      ),
    ).toEqual([
      'https://home-made-platform.vercel.app',
      'https://home-made-platform-q4coc4qmj-mitralearnpvtltd-prog.vercel.app',
    ]);
  });

  it('keeps localhost entries for local development lists', () => {
    expect(
      splitOrigins('http://localhost:5173,http://localhost:5174'),
    ).toEqual(['http://localhost:5173', 'http://localhost:5174']);
  });
});
