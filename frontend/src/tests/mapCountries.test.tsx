import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, act, cleanup } from '@testing-library/react';
import L from 'leaflet';

vi.mock('react-leaflet', async () => {
  const React = await import('react');
  return {
    MapContainer: React.forwardRef(({ children }: any, ref: any) => {
      React.useImperativeHandle(ref, () => ({
        addLayer(layer: any) {
          layer._map = this;
        },
        removeLayer() {},
      }));
      return React.createElement('div', null, children);
    }),
    TileLayer: () => null,
  };
});

vi.mock('../services/api', () => ({
  getEvents: vi.fn(() => Promise.resolve([])),
}));

import MapComponent from '../components/MapComponent';
import { useSportsStore } from '../store/sportsStore';

const feature = (properties: any) => ({
  type: 'Feature',
  properties,
  geometry: {
    type: 'Polygon',
    coordinates: [
      [
        [0, 0],
        [0, 10],
        [10, 10],
        [10, 0],
        [0, 0],
      ],
    ],
  },
});

const event = (country: string) =>
  ({
    id: country,
    country,
    country_code: '',
    sport: 'football',
    homeTeam: 'A',
    awayTeam: 'B',
    score: '0-0',
    status: 'live',
    timestamp: 0,
  }) as any;

describe('MapComponent country boundaries', () => {
  let layers: L.Path[];

  beforeEach(() => {
    layers = [];
    useSportsStore.setState({ liveEvents: [] });
    const original = L.geoJSON;
    vi.spyOn(L, 'geoJSON').mockImplementation(((...args: any[]) => {
      const group = (original as any)(...args) as L.GeoJSON;
      group.addTo = () => group;
      group.eachLayer((layer) => layers.push(layer as L.Path));
      return group;
    }) as any);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  const serve = (data: any, ok = true) => {
    const fetchMock = vi.fn(() =>
      Promise.resolve({ ok, json: () => Promise.resolve(data) })
    );
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  };

  it('loads local boundaries and selects countries using current data', async () => {
    const fetchMock = serve({
      type: 'FeatureCollection',
      features: [
        feature({ NAME: 'France', ISO_A2: '-99', ISO_A2_EH: 'FR' }),
        feature({ NAME: 'India', ISO_A2: 'IN', ISO_A2_EH: 'IN' }),
        feature({ NAME: 'United States of America', ISO_A2: 'US' }),
        feature({ NAME: '<b>Test</b>', ISO_A2: null, ISO_A2_EH: null }),
        feature(null),
      ],
    });
    const first = vi.fn();
    const second = vi.fn();
    const { rerender } = render(<MapComponent onCountrySelect={first} />);
    await waitFor(() => expect(layers.length).toBe(5), { timeout: 3000 });
    expect(fetchMock).toHaveBeenCalledWith(
      '/ne_110m_admin_0_countries.geojson'
    );

    act(() => {
      layers[0].fire('click');
    });
    expect(first).toHaveBeenCalledWith('France');

    rerender(<MapComponent onCountrySelect={second} />);
    act(() => {
      layers[1].fire('click');
      layers[2].fire('click');
      layers[3].fire('click');
      layers[4].fire('click');
    });
    expect(second.mock.calls.map((c) => c[0])).toEqual([
      'India',
      'USA',
      '<b>Test</b>',
      'Unknown country',
    ]);

    act(() => {
      useSportsStore.setState({ liveEvents: [event('India')] });
    });
    layers[1].fire('mouseover');
    layers[1].fire('mouseout');
    expect((layers[1].options as L.PathOptions).fillColor).toBe('#fbbf24');

    const popup = layers[1].getPopup() as L.Popup;
    const content = (popup.getContent() as any)(layers[1]);
    expect(content.textContent).toContain('Events: 1');
    const other = (layers[3].getPopup() as any).getContent()(layers[3]);
    expect(other.querySelector('b')).toBeNull();
    expect(other.textContent).toContain('<b>Test</b>');
  });

  it('restores the default fill opacity when leaving a clicked country', async () => {
    serve({
      type: 'FeatureCollection',
      features: [
        feature({ NAME: 'France', ISO_A2: 'FR' }),
        feature({ NAME: 'India', ISO_A2: 'IN' }),
      ],
    });
    render(<MapComponent onCountrySelect={vi.fn()} />);
    await waitFor(() => expect(layers.length).toBe(2), { timeout: 3000 });
    const style = (i: number) => layers[i].options as L.PathOptions;
    expect(style(0).fillOpacity).toBe(0.65);

    act(() => {
      layers[0].fire('mouseover');
      layers[0].fire('click');
    });
    expect(style(0).fillOpacity).toBe(0.8);
    act(() => {
      useSportsStore.setState({ liveEvents: [event('France')] });
      layers[0].fire('mouseout');
    });
    expect(style(0)).toMatchObject({
      fillOpacity: 0.65,
      fillColor: '#fbbf24',
      weight: 1.5,
      color: '#fff',
    });

    act(() => {
      layers[1].fire('mouseover');
      layers[1].fire('mouseout');
    });
    expect(style(1).fillOpacity).toBe(0.65);
  });

  it('shows a message when the boundaries cannot be loaded', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    serve({}, false);
    render(<MapComponent onCountrySelect={() => {}} />);
    expect(
      (await screen.findByRole('alert', {}, { timeout: 3000 })).textContent
    ).toContain('Could not load country boundaries');
  });

  it('does not add a layer if the map is removed while loading', async () => {
    let resolve: (value: any) => void = () => {};
    const fetchMock = vi.fn(
      () =>
        new Promise((r) => {
          resolve = r;
        })
    );
    vi.stubGlobal('fetch', fetchMock);
    const { unmount } = render(<MapComponent onCountrySelect={() => {}} />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalled(), {
      timeout: 3000,
    });
    unmount();
    await act(async () => {
      resolve({
        ok: true,
        json: () =>
          Promise.resolve({
            type: 'FeatureCollection',
            features: [feature({ NAME: 'India' })],
          }),
      });
    });
    expect(layers.length).toBe(0);
  });
});
