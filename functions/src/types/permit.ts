// Raw record shape returned by DataSF sftu-nd43 API
export interface RawPermit {
  ":id"?: string;
  ":version"?: string;
  ":created_at"?: string;
  ":updated_at"?: string;
  signid?: string;
  startdate?: string;
  enddate?: string;
  starttime?: string;
  endtime?: string;
  sideofstreet?: string;
  category?: string;
  signtype?: string;
  companyname?: string;
  companyphone?: string;
  permitnumber?: string;
  numberofsigns?: string;
  notes?: string;
  _24hourenforcement?: string;
  streetfrontagefeet?: string;
  block?: string;
  lot?: string;
  latitude?: string;
  longitude?: string;
  // Text description of the block face, e.g. "48TH AVE: JUDAH ST to KIRKHAM ST (1400 - 1499)"
  location_1?: string;
  address?: string;
  location_2?: {
    latitude?: number;
    longitude?: number;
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
