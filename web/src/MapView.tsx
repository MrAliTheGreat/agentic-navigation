import { APILoadingStatus, APIProvider, Map, useApiLoadingStatus } from "@vis.gl/react-google-maps";

const BROWSER_KEY = import.meta.env.VITE_GOOGLE_MAPS_BROWSER_KEY;
const DOWNTOWN_ST_JOHNS = { lat: 47.5615, lng: -52.7126 };

export function MapView() {
    if (!BROWSER_KEY) {
        return <p className="map-message">The map needs VITE_GOOGLE_MAPS_BROWSER_KEY in .env. Restart Vite after adding it.</p>;
    }
    return (
        <APIProvider apiKey={BROWSER_KEY}>
            <MapOrMessage />
        </APIProvider>
    );
}

function MapOrMessage() {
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
            defaultCenter={DOWNTOWN_ST_JOHNS}
            defaultZoom={12}
            gestureHandling="greedy"
            reuseMaps
            streetViewControl={false}
            mapTypeControl={false}
            fullscreenControl={false}
            clickableIcons={false}
        />
    );
}
