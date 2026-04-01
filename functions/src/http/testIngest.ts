import * as functions from "firebase-functions";
import {testPollPermitsWithFixture} from "../lib/testPollPermits";
import {logInfo, logError} from "../lib/logger";
import {RawDataSFRecord} from "../types/permit";
import * as path from "path";
import * as fs from "fs";

export const testIngest = functions.https.onRequest(async (request, response) => {
  try {
    logInfo("Manual test ingest triggered");

    const fixturePath = path.join(__dirname, "../../test/fixtures/datasf-sample.json");
    const fixtureExists = fs.existsSync(fixturePath);

    if (!fixtureExists) {
      response.status(404).json({
        error: "Fixture file not found",
        path: fixturePath,
      });
      return;
    }

    const fixtureContent = fs.readFileSync(fixturePath, "utf-8");
    const fixtureData = JSON.parse(fixtureContent);
    const records: RawDataSFRecord[] = Array.isArray(fixtureData) ? fixtureData : [];

    logInfo("Loaded fixture data", {recordCount: records.length});

    const result = await testPollPermitsWithFixture(records);

    response.json({
      success: true,
      result,
    });
  } catch (error) {
    logError(
      "Test ingest failed",
      error instanceof Error ? error : new Error(String(error))
    );
    response.status(500).json({
      error: error instanceof Error ? error.message : String(error),
    });
  }
});
