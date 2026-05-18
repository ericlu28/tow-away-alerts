import { logger } from "firebase-functions";

type LogFields = Record<string, unknown>;

export function logInfo(message: string, fields?: LogFields): void {
  logger.info(message, fields);
}

export function logError(message: string, fields?: LogFields): void {
  logger.error(message, fields);
}

export function logWarn(message: string, fields?: LogFields): void {
  logger.warn(message, fields);
}
