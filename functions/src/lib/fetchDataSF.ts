import { RawPermit } from "../types/permit";
import { logInfo, logError } from "./logger";

const DATASF_URL = "https://data.sfgov.org/resource/sftu-nd43.json";
const PAGE_SIZE = 1000;
const MAX_RETRIES = 3;
const RETRY_BASE_DELAY_MS = 1000;

async function fetchPage(offset: number, appToken: string): Promise<RawPermit[]> {
  const url = `${DATASF_URL}?$limit=${PAGE_SIZE}&$offset=${offset}&$order=:id`;

  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    const response = await fetch(url, {
      headers: { "X-App-Token": appToken },
    });

    if (response.ok) {
      return response.json() as Promise<RawPermit[]>;
    }

    const isLastAttempt = attempt === MAX_RETRIES;
    if (isLastAttempt) {
      throw new Error(`DataSF request failed after ${MAX_RETRIES} attempts: ${response.status} ${response.statusText}`);
    }

    const delay = RETRY_BASE_DELAY_MS * 2 ** (attempt - 1);
    logError("DataSF request failed, retrying", { attempt, status: response.status, delay });
    await new Promise((resolve) => setTimeout(resolve, delay));
  }

  // Unreachable but required for TypeScript
  throw new Error("fetchPage: exhausted retries");
}

export async function fetchAllPermits(appToken: string): Promise<RawPermit[]> {
  const all: RawPermit[] = [];
  let offset = 0;

  while (true) {
    logInfo("Fetching DataSF page", { offset, pageSize: PAGE_SIZE });
    const page = await fetchPage(offset, appToken);

    if (page.length === 0) break;

    all.push(...page);
    offset += page.length;

    if (page.length < PAGE_SIZE) break;
  }

  logInfo("DataSF fetch complete", { totalRecords: all.length });
  return all;
}
