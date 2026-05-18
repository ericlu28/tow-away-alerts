"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.logInfo = logInfo;
exports.logError = logError;
exports.logWarn = logWarn;
const firebase_functions_1 = require("firebase-functions");
function logInfo(message, fields) {
    firebase_functions_1.logger.info(message, fields);
}
function logError(message, fields) {
    firebase_functions_1.logger.error(message, fields);
}
function logWarn(message, fields) {
    firebase_functions_1.logger.warn(message, fields);
}
//# sourceMappingURL=logger.js.map