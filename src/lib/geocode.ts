// Place search using Photon (OpenStreetMap data, no API key): https://photon.komoot.io
export interface PlaceHit {
  name: string;
  detail: string;
  lat: number;
  lng: number;
}

interface PhotonFeature {
  geometry: { coordinates: [number, number] };
  properties: { name?: string; street?: string; housenumber?: string; city?: string; district?: string; state?: string; country?: string; osm_value?: string };
}

export async function searchPlaces(q: string, near?: { lat: number; lng: number }, signal?: AbortSignal): Promise<PlaceHit[]> {
  const url = new URL("https://photon.komoot.io/api/");
  url.searchParams.set("q", q);
  url.searchParams.set("limit", "7");
  if (near) {
    url.searchParams.set("lat", near.lat.toFixed(4));
    url.searchParams.set("lon", near.lng.toFixed(4));
  }
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`Search failed (${res.status})`);
  const json = (await res.json()) as { features: PhotonFeature[] };
  return json.features.map((f) => {
    const p = f.properties;
    const street = [p.street, p.housenumber].filter(Boolean).join(" ");
    const name = p.name || street || p.city || q;
    const detail = [p.name ? street : "", p.district, p.city, p.state, p.country].filter((x) => x && x !== name).filter((x, i, a) => a.indexOf(x) === i).join(", ");
    return { name, detail, lng: f.geometry.coordinates[0], lat: f.geometry.coordinates[1] };
  });
}
