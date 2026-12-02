import { describe, expect, it } from 'vitest';
import { desktopScaleFor } from './desktopScale';

describe('desktopScaleFor', () => {
  it('leaves phones and full-size desktops alone', () => {
    expect(desktopScaleFor(375)).toBe(1);
    expect(desktopScaleFor(767)).toBe(1);
    expect(desktopScaleFor(1280)).toBe(1);
    expect(desktopScaleFor(1920)).toBe(1);
  });
  it('shrinks the design to fit between 768 and 1280', () => {
    expect(desktopScaleFor(768)).toBeCloseTo(0.6);
    expect(desktopScaleFor(960)).toBeCloseTo(0.75);
  });
});
