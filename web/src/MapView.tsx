import { AdvancedMarker, APILoadingStatus, APIProvider, Map, Polyline, useApiLoadingStatus, useMap } from "@vis.gl/react-google-maps";
import { useEffect } from "react";
import type { LatLng } from "../../server/src/maps/provider";

const BROWSER_KEY = import.meta.env.VITE_GOOGLE_MAPS_BROWSER_KEY;
const DOWNTOWN_ST_JOHNS = { lat: 47.5615, lng: -52.7126 };

type Props = { origin: LatLng | null; stops: { name: string; location: LatLng }[]; path: LatLng[] | null; follow: boolean };

export function MapView(props: Props) {
    if (!BROWSER_KEY) {
        return <p className="map-message">The map needs VITE_GOOGLE_MAPS_BROWSER_KEY in .env. Restart Vite after adding it.</p>;
    }
    return (
        <APIProvider apiKey={BROWSER_KEY}>
            <MapOrMessage {...props} />
        </APIProvider>
    );
}

function MapOrMessage(props: Props) {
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
            <TripMarkers {...props} />
        </Map>
    );
}

type GoogleMap = NonNullable<ReturnType<typeof useMap>>;

function showAll(map: GoogleMap, points: LatLng[]) {
    if (points.length === 1) {
        map.panTo(points[0]);
        return;
    }
    const lats = points.map((point) => point.lat);
    const lngs = points.map((point) => point.lng);
    const box = { north: Math.max(...lats), south: Math.min(...lats), east: Math.max(...lngs), west: Math.min(...lngs) };
    map.fitBounds(box, 60);
}

function TripMarkers({ origin, stops, path, follow }: Props) {
    const map = useMap();

    useEffect(() => {
        const points = [...stops.map((stop) => stop.location), ...(path ?? []), ...(origin ? [origin] : [])];
        // While driving, the map stays on the user.
        if (map && points.length > 0 && !follow) showAll(map, points);
    }, [map, origin, stops, path, follow]);

    useEffect(() => {
        if (follow) map?.setZoom(16);
    }, [map, follow]);

    useEffect(() => {
        if (follow && origin) map?.panTo(origin);
    }, [map, follow, origin]);

    return (
        <>
            {path && <Polyline path={path} strokeColor="#1a5fd0" strokeWeight={5} strokeOpacity={0.8} />}
            {origin && (
                <AdvancedMarker position={origin} title="Starting point">
                    <div className="origin-dot" />
                </AdvancedMarker>
            )}
            {stops.map((stop, index) => (
                <AdvancedMarker key={index} position={stop.location} title={stop.name}>
                    <div className="stop-pin">{index + 1}</div>
                </AdvancedMarker>
            ))}
        </>
    );
}
