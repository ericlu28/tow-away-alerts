import { RawPermit } from "../types/permit";
import { logInfo, logError } from "./logger";

const DATASF_URL = "https://data.sfgov.org/api/v3/views/sftu-nd43/query.json";
const PAGE_SIZE = 1000;
const MAX_RETRIES = 3;
const RETRY_BASE_DELAY_MS = 1000;

/**
 * Fetches a single page of permit records from DataSF with exponential backoff retry.
 * Throws an error if all MAX_RETRIES attempts fail.
 */
async function fetchPage(pageNumber: number, appToken: string): Promise<RawPermit[]> {
  const url = `${DATASF_URL}?pageNumber=${pageNumber}&pageSize=${PAGE_SIZE}&app_token=${appToken}`;

  // Backoff formula: RETRY_BASE_DELAY_MS * 2 ** (attempt - 1) — 1s, 2s, 4s, …
  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    const response = await fetch(url);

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

/**
 * Paginates through all DataSF permit pages and returns the full result set.
 * Stops when an empty page is returned or when a page is shorter than PAGE_SIZE,
 * indicating the last page has been reached.
 */
export async function fetchAllPermits(appToken: string): Promise<RawPermit[]> {
  const all: RawPermit[] = [];
  let pageNumber = 1;

  while (true) {
    logInfo("Fetching DataSF page", { pageNumber, pageSize: PAGE_SIZE });
    const page = await fetchPage(pageNumber, appToken);

    if (page.length === 0) break;

    all.push(...page);
    pageNumber++;

    if (page.length < PAGE_SIZE) break;
  }

  logInfo("DataSF fetch complete", { totalRecords: all.length });
  return all;
}
