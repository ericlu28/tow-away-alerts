import { fetchAllPermits } from "../src/lib/fetchDataSF";
import { RawPermit } from "../src/types/permit";

const APP_TOKEN = "test-token";

function makePermit(id: string): RawPermit {
  return { ":id": id, signid: id };
}

function mockFetch(pages: RawPermit[][]): jest.SpyInstance {
  let call = 0;
  return jest.spyOn(global, "fetch").mockImplementation(() => {
    const page = pages[call++] ?? [];
    return Promise.resolve({
      ok: true,
      json: () => Promise.resolve(page),
    } as Response);
  });
}

afterEach(() => jest.restoreAllMocks());

describe("fetchAllPermits", () => {
  it("returns all records from a single page", async () => {
    const page = [makePermit("1"), makePermit("2")];
    mockFetch([page]);

    const result = await fetchAllPermits(APP_TOKEN);
    expect(result).toHaveLength(2);
  });

  it("fetches multiple pages until an empty page is returned", async () => {
    const page1 = Array.from({ length: 1000 }, (_, i) => makePermit(`p1-${i}`));
    const page2 = [makePermit("p2-0"), makePermit("p2-1")];
    const empty: RawPermit[] = [];
    mockFetch([page1, page2, empty]);

    const result = await fetchAllPermits(APP_TOKEN);
    expect(result).toHaveLength(1002);
  });

  it("stops fetching when a partial page is returned", async () => {
    // A page smaller than PAGE_SIZE means it's the last one — no need to fetch again
    const partial = [makePermit("1"), makePermit("2")];
    const fetchSpy = mockFetch([partial]);

    await fetchAllPermits(APP_TOKEN);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("retries on non-200 response and succeeds on second attempt", async () => {
    const page = [makePermit("1")];
    let call = 0;
    jest.spyOn(global, "fetch").mockImplementation(() => {
      call++;
      if (call === 1) {
        return Promise.resolve({ ok: false, status: 503, statusText: "Service Unavailable" } as Response);
      }
      return Promise.resolve({ ok: true, json: () => Promise.resolve(page) } as Response);
    });

    const result = await fetchAllPermits(APP_TOKEN);
    expect(result).toHaveLength(1);
  });

  it("throws after exhausting all retries", async () => {
    jest.spyOn(global, "fetch").mockResolvedValue({
      ok: false,
      status: 500,
      statusText: "Internal Server Error",
    } as Response);

    await expect(fetchAllPermits(APP_TOKEN)).rejects.toThrow("DataSF request failed after 3 attempts");
  });

  it("sends the app token as a header", async () => {
    const fetchSpy = mockFetch([[makePermit("1")]]);

    await fetchAllPermits(APP_TOKEN);
    expect(fetchSpy).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ headers: { "X-App-Token": APP_TOKEN } })
    );
  });
});
