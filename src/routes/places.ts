/** Where the map starts when nothing of the member's own says where. Large towns, by their middle; nothing here is anyone's address. */
import type { LatLng } from './geo'

export interface Town extends LatLng {
    name: string
}
export const towns: Town[] = [
    { name: 'Boston', lat: 42.3601, lng: -71.0589 },
    { name: 'Chicago', lat: 41.8781, lng: -87.6298 },
    { name: 'Denver', lat: 39.7392, lng: -104.9903 },
    { name: 'Los Angeles', lat: 34.0522, lng: -118.2437 },
    { name: 'New York', lat: 40.7128, lng: -74.006 },
    { name: 'Portland', lat: 45.5152, lng: -122.6784 },
    { name: 'San Francisco', lat: 37.7749, lng: -122.4194 },
    { name: 'Seattle', lat: 47.6062, lng: -122.3321 },
    { name: 'Washington', lat: 38.9072, lng: -77.0369 },
    { name: 'Toronto', lat: 43.6532, lng: -79.3832 },
    { name: 'London', lat: 51.5074, lng: -0.1278 },
    { name: 'Paris', lat: 48.8566, lng: 2.3522 },
    { name: 'Berlin', lat: 52.52, lng: 13.405 },
    { name: 'Madrid', lat: 40.4168, lng: -3.7038 },
    { name: 'Lisbon', lat: 38.7223, lng: -9.1393 },
    { name: 'Tokyo', lat: 35.6762, lng: 139.6503 },
    { name: 'Sydney', lat: -33.8688, lng: 151.2093 },
    { name: 'Cape Town', lat: -33.9249, lng: 18.4241 },
]
