/// <reference types="vite/client" />
import { MapContainer, TileLayer } from 'react-leaflet';
import { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import { useSportsStore } from '../store/sportsStore';

/**
 * Props expected by the MapComponent.
 */
interface MapComponentProps {
  onCountrySelect: (countryName: string) => void;
}

// Mapping ISO codes to our event country names
const codeToCountryName: { [key: string]: string } = {
  US: 'USA',
  GB: 'England',
  ES: 'Spain',
  IN: 'India',
  AU: 'Australia',
  RU: 'Russia',
  JP: 'Japan',
};

const countryNames = (feature?: { properties?: any }) => {
  const properties = feature?.properties;
  const eh = properties?.ISO_A2_EH;
  const code = eh && eh !== '-99' ? eh : properties?.ISO_A2;
  const originalName: string =
    typeof properties?.NAME === 'string' && properties.NAME
      ? properties.NAME
      : 'Unknown country';
  const countryName =
    (typeof code === 'string' && codeToCountryName[code]) || originalName;
  return { originalName, countryName };
};

const countEvents = (countryName: string) =>
  useSportsStore
    .getState()
    .liveEvents.filter((e: { country: string }) => e.country === countryName)
    .length;

const getColor = (count: number) => {
  if (count > 5) return '#dc2626';
  if (count > 2) return '#f97316';
  if (count > 0) return '#fbbf24';
  return '#d1d5db';
};

const popupContent = (name: string, count: number) => {
  const div = document.createElement('div');
  div.className = 'p-2 text-center';
  const strong = document.createElement('strong');
  strong.textContent = name;
  const small = document.createElement('small');
  small.textContent = 'Events: ' + count;
  div.append(strong, document.createElement('br'), small);
  return div;
};

/**
 * Core React-Leaflet Map component that renders the global interactive map.
 * Loads GeoJSON boundaries, binds click events, and dynamically shades countries based on live events.
 *
 * @param {MapComponentProps} props - The component props.
 * @returns {JSX.Element} The rendered MapContainer.
 */
export default function MapComponent({ onCountrySelect }: MapComponentProps) {
  const mapRef = useRef<L.Map | null>(null);
  const geoJsonLayerRef = useRef<L.GeoJSON | null>(null);
  const onCountrySelectRef = useRef(onCountrySelect);
  const [loadError, setLoadError] = useState(false);
  const { liveEvents } = useSportsStore();

  useEffect(() => {
    onCountrySelectRef.current = onCountrySelect;
  }, [onCountrySelect]);

  useEffect(() => {
    let cancelled = false;

    const initializeMap = async () => {
      const map = mapRef.current;
      if (!map) {
        console.error('Map not found');
        setLoadError(true);
        return;
      }

      try {
        const response = await fetch(
          import.meta.env.BASE_URL + 'ne_110m_admin_0_countries.geojson'
        );
        if (!response.ok) {
          throw new Error('Could not load country boundaries');
        }
        const geoJsonData = await response.json();
        if (cancelled) return;

        if (geoJsonLayerRef.current) {
          map.removeLayer(geoJsonLayerRef.current);
        }

        const geoJsonLayer = L.geoJSON(geoJsonData, {
          interactive: true,
          style: (feature) => ({
            fillColor: getColor(countEvents(countryNames(feature).countryName)),
            color: '#fff',
            weight: 1.5,
            opacity: 1,
            fillOpacity: 0.65,
          }),
          onEachFeature: (feature, layer) => {
            const { originalName, countryName } = countryNames(feature);
            const path = layer as L.Path;

            layer.on('click', function (e: L.LeafletMouseEvent) {
              onCountrySelectRef.current(countryName);
              (e.target as L.Path).setStyle({
                weight: 3,
                color: '#3b82f6',
                fillOpacity: 0.8,
              });
            });
            layer.on('mouseover', () => {
              path.setStyle({ weight: 2.5, color: '#3b82f6' });
            });
            layer.on('mouseout', () => {
              path.setStyle({
                fillColor: getColor(countEvents(countryName)),
                weight: 1.5,
                color: '#fff',
                fillOpacity: 0.65,
              });
            });

            layer.bindPopup(() =>
              popupContent(originalName, countEvents(countryName))
            );
          },
        });

        geoJsonLayer.addTo(map);
        geoJsonLayerRef.current = geoJsonLayer;
      } catch (error) {
        if (!cancelled) {
          console.error('Failed to load GeoJSON:', error);
          setLoadError(true);
        }
      }
    };

    const timer = setTimeout(() => {
      void initializeMap();
    }, 500);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, []);

  // Update colors when events change
  useEffect(() => {
    if (geoJsonLayerRef.current) {
      geoJsonLayerRef.current.eachLayer((layer: L.Layer) => {
        const path = layer as L.Path & { feature?: { properties?: any } };
        if (path.feature) {
          const { countryName } = countryNames(path.feature);
          path.setStyle({
            fillColor: getColor(
              liveEvents.filter((e) => e.country === countryName).length
            ),
          });
        }
      });
    }
  }, [liveEvents]);

  return (
    <div className="relative w-full h-full">
      <MapContainer
        ref={mapRef}
        center={[20, 0]}
        zoom={2}
        style={{ width: '100%', height: '100%' }}
        zoomControl={true}
      >
        <TileLayer
          attribution="&copy; OpenStreetMap contributors"
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
        />
      </MapContainer>

      {loadError && (
        <div
          role="alert"
          className="absolute top-4 left-4 bg-black bg-opacity-80 text-white p-3 rounded-lg text-sm z-[999]"
        >
          Could not load country boundaries. Reload the page to try again.
        </div>
      )}

      {/* Instructions */}
      <div className="absolute bottom-4 left-4 bg-black bg-opacity-80 text-white p-3 rounded-lg text-sm z-[999] pointer-events-none">
        <p className="font-semibold">👆 Click any country for events</p>
        <p className="text-xs mt-2">
          🔴 Red = 5+ | 🟠 Orange = 2-5 | 🟡 Yellow = 1+ events
        </p>
      </div>
    </div>
  );
}
