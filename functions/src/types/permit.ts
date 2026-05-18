// Raw record shape returned by DataSF sftu-nd43 API
export interface RawPermit {
  ":id"?: string;
  ":version"?: string;
  signid?: string;
  startdate?: string;
  enddate?: string;
  starttime?: string;
  endtime?: string;
  streetname?: string;
  crossstreetfrom?: string;
  crossstreetto?: string;
  sidenumber?: string;
  sideofstreet?: string;
  category?: string;
  signtype?: string;
  companyname?: string;
  companyphonenum?: string;
  permitnumber?: string;
  numberofsigns?: string;
  notes?: string;
  "24hourenforcement"?: string;
  streetfrontagefeet?: string;
  block?: string;
  lot?: string;
  latitude?: string;
  longitude?: string;
  location?: string;
  location_2?: {
    latitude?: string;
    longitude?: string;
    human_address?: string;
  };
  updatedon?: string;
  datetimeentered?: string;
  datetimeposted?: string;
  source?: string;
  cnn?: string;
}

// Normalized permit stored in Firestore
export interface PermitSnapshot {
  sourceId: string;
  sourceType: "sftu-nd43";
  rawStatus: string | null;
  startAt: string | null;
  endAt: string | null;
  streetName: string | null;
  crossStreetFrom: string | null;
  crossStreetTo: string | null;
  sideOfStreet: string | null;
  fullText: string | null;
  latitude: number | null;
  longitude: number | null;
  geohash: string | null;
  isActive: boolean;
  matchingStatus: "pending" | "complete" | "skipped";
  firstSeenAt: string;
  lastSeenAt: string;
  rawPayload: RawPermit;
}
