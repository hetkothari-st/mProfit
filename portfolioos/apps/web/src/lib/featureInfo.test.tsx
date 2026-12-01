// @vitest-environment jsdom
import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { FEATURE_INFO, ROUTE_INFO } from './featureInfo';
import { FeatureInfo } from '@/components/ui/FeatureInfo';
import { PageHeader } from '@/components/layout/PageHeader';

if (!('ResizeObserver' in globalThis)) {
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

afterEach(() => cleanup());

describe('feature info copy', () => {
  it('gives every entry a title and three short one-liners', () => {
    for (const [key, v] of Object.entries(FEATURE_INFO)) {
      expect(v.title.length, key).toBeGreaterThan(0);
      for (const line of [v.what, v.does, v.helps]) {
        expect(line.length, `${key}: ${line}`).toBeGreaterThan(10);
        expect(line.length, `${key}: too long`).toBeLessThanOrEqual(90);
        expect(line.endsWith('.'), `${key}: ${line}`).toBe(true);
      }
    }
  });

  it('points every route at an existing entry', () => {
    for (const [route, key] of Object.entries(ROUTE_INFO)) {
      expect(route.startsWith('/')).toBe(true);
      expect(FEATURE_INFO[key], route).toBeDefined();
    }
  });
});

describe('FeatureInfo', () => {
  it('shows what, does and helps when clicked', async () => {
    render(<FeatureInfo id="dash.networth" />);
    expect(screen.queryByText('Everything you own, added up.')).toBeNull();
    const btn = screen.getByRole('button', { name: 'About Net worth' });
    await act(async () => { fireEvent.click(btn); });
    expect(screen.getByText('Everything you own, added up.')).toBeTruthy();
    expect(screen.getByText('What')).toBeTruthy();
    expect(screen.getByText('Does')).toBeTruthy();
    expect(screen.getByText('Helps')).toBeTruthy();
  });

  it('does not let the click reach a link or card around it', async () => {
    let outer = 0;
    render(<div onClick={() => { outer++; }}><FeatureInfo id="dash.networth" /></div>);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'About Net worth' })); });
    expect(outer).toBe(0);
  });
});

describe('PageHeader info', () => {
  it('adds the route’s "i" and keeps the heading name clean', () => {
    render(<MemoryRouter initialEntries={['/tax']}><PageHeader title="Tax Planning" /></MemoryRouter>);
    expect(screen.getByRole('heading', { name: 'Tax Planning' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'About Tax Planning' })).toBeTruthy();
  });

  it('shows nothing extra on a route without an entry', () => {
    render(<MemoryRouter initialEntries={['/somewhere-new']}><PageHeader title="Hello" /></MemoryRouter>);
    expect(screen.queryByRole('button', { name: /^About/ })).toBeNull();
  });
});
