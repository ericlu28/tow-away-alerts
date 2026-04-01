export interface RawDataSFRecord {
  DateTimeEntered?: string;
  DateTimePosted?: string;
  UpdatedOn?: string;
  Category?: string;
  Source?: string;
  SignType?: string;
  CompanyName?: string;
  CompanyPhone?: string;
  PermitNumber?: string;
  NumberOfSigns?: string | number;
  StartDate?: string;
  EndDate?: string;
  StartTime?: string;
  EndTime?: string;
  Notes?: string;
  "24HourEnforcement"?: string;
  SignID?: string;
  SideOfStreet?: string;
  location?: string;
  address?: string;
  cnn?: string;
  StreetFrontageFeet?: string | number;
  Block?: string;
  Lot?: string;
  Latitude?: string | number;
  Longitude?: string | number;
}

export interface DataSFResponse {
  data: RawDataSFRecord[];
  meta?: {
    totalRecords?: number;
    page?: number;
  };
}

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
