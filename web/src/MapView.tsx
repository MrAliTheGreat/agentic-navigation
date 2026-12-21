import { AdvancedMarker, APILoadingStatus, APIProvider, Map, useApiLoadingStatus, useMap } from "@vis.gl/react-google-maps";
import { useEffect } from "react";
import type { LatLng } from "../../server/src/maps/provider";

const BROWSER_KEY = import.meta.env.VITE_GOOGLE_MAPS_BROWSER_KEY;
const DOWNTOWN_ST_JOHNS = { lat: 47.5615, lng: -52.7126 };

type Props = { origin: LatLng | null };

export function MapView({ origin }: Props) {
    if (!BROWSER_KEY) {
        return <p className="map-message">The map needs VITE_GOOGLE_MAPS_BROWSER_KEY in .env. Restart Vite after adding it.</p>;
    }
    return (
        <APIProvider apiKey={BROWSER_KEY}>
            <MapOrMessage origin={origin} />
        </APIProvider>
    );
}

function MapOrMessage({ origin }: Props) {
    const status = useApiLoadingStatus();
    if (status === APILoadingStatus.AUTH_FAILURE) {
        return <p className="map-message">Google refused the map key. Check its restrictions, and open the app at http://localhost:5173.</p>;
    }
    if (status === APILoadingStatus.FAILED) {
        return <p className="map-message">The map couldn't load. Check your connection and reload the page.</p>;
    }
    return (
        <Map
            className="map"
            mapId="DEMO_MAP_ID"
            defaultCenter={DOWNTOWN_ST_JOHNS}
            defaultZoom={12}
            gestureHandling="greedy"
            reuseMaps
            streetViewControl={false}
            mapTypeControl={false}
            fullscreenControl={false}
            clickableIcons={false}
        >
            {origin && <OriginMarker location={origin} />}
        </Map>
    );
}

function OriginMarker({ location }: { location: LatLng }) {
    const map = useMap();
    useEffect(() => map?.panTo(location), [map, location]);
    return (
        <AdvancedMarker position={location} title="Starting point">
            <div className="origin-dot" />
        </AdvancedMarker>
    );
}
