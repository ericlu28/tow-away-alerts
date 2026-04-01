import * as functions from "firebase-functions";
import {logInfo} from "./lib/logger";

export const helloWorld = functions.https.onRequest((request, response) => {
  logInfo("Hello world function invoked");
  response.send("Hello from Firebase!");
});

export {pollPermits} from "./jobs/pollPermits";
export {testIngest} from "./http/testIngest";
