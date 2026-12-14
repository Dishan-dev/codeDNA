import { describe, expect, it } from 'vitest';
import { deployedUiTarget } from './deployed-ui';

describe('targets for hosted UI checks', () => {
  const approved = new Set(['https://shop.example.com']);

  it('accepts pages under an approved deployment origin', () => {
    expect(deployedUiTarget('https://shop.example.com/checkout/', approved)).toMatchObject({ url: 'https://shop.example.com/checkout' });
  });

  it('rejects other origins, local apps, and URLs for changing data', () => {
    for (const address of ['https://other.example.com', 'http://localhost:3000', 'https://shop.example.com/account/sign-out', 'https://shop.example.com/account/%64elete']) {
      expect(deployedUiTarget(address, approved)).toHaveProperty('problem');
    }
  });
});
