export interface RawDataSFRecord {
  ":id"?: string;
  ":version"?: string;
  ":created_at"?: string;
  ":updated_at"?: string;
  datetimeentered?: string;
  datetimeposted?: string;
  updatedon?: string;
  category?: string;
  source?: string;
  signtype?: string;
  companyname?: string;
  companyphone?: string;
  permitnumber?: string;
  numberofsigns?: string | number;
  startdate?: string;
  enddate?: string;
  starttime?: string;
  endtime?: string;
  notes?: string;
  _24hourenforcement?: string;
  signid?: string;
  sideofstreet?: string;
  location_1?: string;
  address?: string;
  cnn?: string;
  streetfrontagefeet?: string | number;
  block?: string;
  lot?: string;
  latitude?: string | number;
  longitude?: string | number;
  location_2?: {
    latitude?: number;
    longitude?: number;
    human_address?: string;
  };
}

export type DataSFResponse = RawDataSFRecord[];

export interface NormalizedPermit {
  sourceId: string;
  sourceType: "datasf-sftu-nd43";
  rawStatus: string;
  startAt: string;
  endAt: string;
  streetName: string;
  location: {
    latitude: number;
    longitude: number;
  };
  geohash: string;
  latitude: number;
  longitude: number;
  address: string;
  notes: string;
  permitNumber: string;
  companyName: string;
  companyPhone: string;
  category: string;
  source: string;
  sideOfStreet: string;
  numberOfSigns: number;
  is24HourEnforcement: boolean;
  isActive: boolean;
  firstSeenAt: string;
  lastSeenAt: string;
  rawPayload: RawDataSFRecord;
}

export interface IngestRunRecord {
  startedAt: string;
  finishedAt: string;
  status: "success" | "partial" | "failed";
  recordsFetched: number;
  recordsInserted: number;
  recordsUpdated: number;
  recordsSkipped: number;
  recordsFailed: number;
  errorSummary?: string;
  errors?: Array<{
    record?: RawDataSFRecord;
    error: string;
  }>;
}

export interface IngestStats {
  fetched: number;
  inserted: number;
  updated: number;
  skipped: number;
  failed: number;
  errors: Array<{
    record?: RawDataSFRecord;
    error: string;
  }>;
}
